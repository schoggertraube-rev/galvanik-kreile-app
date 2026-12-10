"use client";
import {PACKAGE_ASSIGN_COPY} from '@/ui/situationCatalog';
import {readServerReachability,readWithDeviceFallback,subscribeServerReachability} from '@/lib/offline/serverReachability';
import {OFFLINE_TAKEOVER_COPY} from '@/ui/situationCatalog';
import {PackageOnsiteEditor} from "./PackageOnsiteEditor";
import {PACKAGE_ONSITE_COPY} from "@/ui/situationCatalog";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button, Dialog, Textfeld, Hinweis, Icon } from "@/ui/kr";
import type { GlobalCreatePorts } from "../GlobalCreateFlow";
import {recognizeNoteConcerns,type EingangVorschlag,type EingangVorschlagOption,type IntakeCapture,type IntakeNoteReading} from "../captureContract";
import {EINGANG_VORSCHLAG_COPY,INTAKE_CAPTURE_VIEW_COPY} from '@/ui/eingangCopy';
import { retainPendingOriginal, readPendingOriginals, acknowledgePendingOriginal } from "../pendingOriginals";
import { findRecognizedCustomers } from "../customerRecognition";
import { uploadIntakeOriginal } from "../intakeOriginalUpload";
import { Mic } from "lucide-react";
import QRCode from "qrcode";
import Image from "next/image";
import { getIntakeDeviceId, type IntakeDeviceRequest } from "../deviceContract";
import {CAPTURE_COPY,type IntakeQuoteCandidate} from '@/ui/situationCatalog';
import {IntakeSituation} from "./IntakeSituation";
import { Positionskamera } from '@/ui/kr/Positionskamera';
import styles from './IntakeCaptureDialog.module.css';

type SpeechRecognitionLike={continuous:boolean;interimResults:boolean;lang:string;start:()=>void;stop:()=>void;onend:(()=>void)|null;onerror:(()=>void)|null;onresult:((event:{resultIndex:number;results:{length:number;[index:number]:{[index:number]:{transcript:string}}}})=>void)|null};
type SpeechRecognitionConstructor=new()=>SpeechRecognitionLike;

type NoteRead =
  | { status: "reading" }
  | { status: "failed"; message: string; manual?: boolean }
  | { status: "ready"; data: IntakeNoteReading; customers: Array<{ id: string; name: string }> };
const READ_TIMEOUT_MS = 12_000;

type Props = { resumePendingId?:string|null;resumeSourceId?:string|null;startOnsite?:boolean; ports: GlobalCreatePorts; handoverToken?: string | null; mode?:"eingang"|"datei"|"eingangsfoto"|"visitenkarte"; onClose: (message?: string) => void;
  onAdopt?:(capture:IntakeCapture,message:string)=>void; onOrder: (customerId?: string, capture?: IntakeCapture) => void; onCustomer: (capture?: IntakeCapture) => void | string };
type PendingFile = { file: File; id: string; itemId: string; captureOrigin: "warenfoto" | "dokument";takeover?:import('../captureContract').IntakeOriginalTakeover;deviceCapturedAt?:string };
const CAMERA_DEVICE_QUERY = "(max-width: 1279px), (pointer: coarse)";
const subscribeDevice = (changed: () => void) => { const query = matchMedia(CAMERA_DEVICE_QUERY); query.addEventListener("change", changed); return () => query.removeEventListener("change", changed); };
const deviceSnapshot = () => matchMedia(CAMERA_DEVICE_QUERY).matches;
const serverDeviceSnapshot = () => false;
export function IntakeCaptureDialog({ resumePendingId,resumeSourceId,startOnsite,ports,handoverToken,mode,onAdopt,onClose,onOrder,onCustomer }: Props) {
  const {readCaptureNote,searchIntakeCustomers,getCaptureScope,getCapture:readCapture,deviceRequest,saveCaptureNote,discardCapture,readCaptureProposal,runCaptureProposal}=ports;
  const findNoteCustomers = useEffectEvent((value: string) => findRecognizedCustomers(value, searchIntakeCustomers));
  const getCapture=useMemo(()=>readCapture?async(id:string)=>readCapture(id,undefined,{packageExpectation:false}):undefined,[readCapture]);
  const [onsite,setOnsite]=useState(startOnsite??Boolean(resumeSourceId));
  const [itemId, setItemId] = useState(() => crypto.randomUUID());
  const [scope, setScope] = useState<string | null>(null);


  const [text, setText] = useState("");
  const [situationRequested,setSituationRequested]=useState(false);
  const [capture, setCapture] = useState<IntakeCapture | null>(null);
  const quoteCandidates:IntakeQuoteCandidate[]=capture?.packageContext?.status==='OK'?capture.packageContext.candidates.filter(row=>row.kind==='quote').map(row=>({id:row.id,number:row.number,customer:row.customerName??'',accepted:row.state==='accepted',edition:row.edition??1,goodsHere:row.goodsHere??false,location:row.location??null})):[];
  const packageAssignKeys=useRef(new Map<string,string>());
  const concerns = useMemo(() => recognizeNoteConcerns(text), [text]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [noteRead, setNoteRead] = useState<NoteRead | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [createContext, setCreateContext] = useState<{ customerId: string; label: string } | null>(null);
  const [contextLoading, setContextLoading] = useState(!mode && Boolean(ports.getCreateContext));
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextAttempt, setContextAttempt] = useState(0);
  const getCreateContext = ports.getCreateContext;
  const [busy, setBusy] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const openedAt = useRef(new Date().toISOString());
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [cameraPreview, setCameraPreview] = useState<{ id: string | null; url: string } | null>(null);
  const [automaticRetry, setAutomaticRetry] = useState(true);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [photoRequest, setPhotoRequest] = useState<IntakeDeviceRequest | null>(null);
  const [pendingRequests, setPendingRequests] = useState<IntakeDeviceRequest[]>([]);
  const [receiving, setReceiving] = useState(handoverToken !== undefined && handoverToken !== null);
  const [deviceWorking, setDeviceWorking] = useState(false);
  const deviceInFlight = useRef(false);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrLink, setQrLink] = useState<string | null>(null);
  const [closeRequested, setCloseRequested] = useState(false);
  const [hidePreviousResult,setHidePreviousResult]=useState(false);
  const discardKey=useRef(crypto.randomUUID());
  const proposalKeys=useRef(new Map<string,string>());
  const [proposal,setProposal]=useState<{key:string;value:EingangVorschlag}|null>(null);
  const [proposalFailure,setProposalFailure] = useState<{ key: string; message: string } | null>(null);
  const [proposalAttempt,setProposalAttempt] = useState(0);
  const localInput = useRef(false);
  const earlyNote = useRef<{ text: string; stand: string; dismissed: string[] } | null>(null);
  const photoRequestId = photoRequest?.id;
  const blockedReceiver = receiving && photoRequest === null;
  const cameraAvailable = useSyncExternalStore(subscribeDevice, deviceSnapshot, serverDeviceSnapshot);
  const [cameraRequested, setCameraRequested] = useState(Boolean(mode || handoverToken));
  const input = useRef<HTMLInputElement>(null);
  const kameraAusloeser = useRef<HTMLButtonElement>(null);
  const [dictating,setDictating]=useState(false);
  const speech=useRef<SpeechRecognitionLike|null>(null);
  const inFlight = useRef(false);
  const textstand = useRef(crypto.randomUUID());
  const lastSaved = useRef("");
  const savedCapture = useRef<IntakeCapture | null>(null);
  const expectationVersions=useRef(new Map<string,Promise<IntakeCapture['packageContext']>>());
  const packageContext=capture?.packageContext;
  const expectationId=capture?.id,expectationVersion=capture?.version,expectationKind=capture?.recognition?.kind,hasExpectation=Boolean(capture?.packageContext);
  const proposalKey=expectationId&&expectationVersion!==undefined?`${expectationId}:${expectationVersion}`:null;
  useEffect(()=>{
    if (mode || receiving || !expectationId || !proposalKey || !readCaptureProposal) return;
    let active = true;
    const unavailable = () => setProposalFailure({key:proposalKey, message:INTAKE_CAPTURE_VIEW_COPY.proposalUnavailable});
    const deadline = setTimeout(() => { active = false; unavailable(); }, READ_TIMEOUT_MS);
    void readCaptureProposal(expectationId).then(result => {
      if (!active) return;
      if (result.code === "OK") {
        setProposal({key:proposalKey, value:result.vorschlag});
        setProposalFailure(null);
      } else setProposalFailure({key:proposalKey, message:result.message});
    }).catch(() => { if (active) unavailable(); }).finally(() => clearTimeout(deadline));
    return () => { active = false; clearTimeout(deadline); };
  }, [mode, receiving, expectationId, proposalKey, readCaptureProposal, proposalAttempt]);
  useEffect(()=>{
    if(!expectationId||expectationVersion===undefined||expectationKind!=='ware'||!readCapture)return;
    const key=expectationId+':'+expectationVersion;
    if(hasExpectation){expectationVersions.current.set(key,Promise.resolve(packageContext));return;}
    let request=expectationVersions.current.get(key);
    if(!request){request=readCapture(expectationId,undefined,{packageExpectation:true}).then(result=>{
      if(result.code!=='OK'||result.capture.id!==expectationId||result.capture.version!==expectationVersion)throw Error('PACKAGE_EXPECTATION_VERSION_CHANGED');
      return result.capture.packageContext;
    });expectationVersions.current.set(key,request);}
    let active=true;
    void request.then(context=>{
      if(active)setCapture(current=>current?.id===expectationId&&current.version===expectationVersion?{...current,packageContext:context}:current);
    }).catch(failure=>{console.error('[PACKAGE_EXPECTATION_REFRESH_FAILED]',failure);if(active)setError(PACKAGE_ASSIGN_COPY.unavailable);});
    return()=>{active=false;};
  },[expectationId,expectationVersion,expectationKind,hasExpectation,packageContext,readCapture]);
  const pendingNoteWrites = useRef(Promise.resolve());
  useEffect(()=>{if(!resumeSourceId||!getCapture)return;let active=true;void getCapture(resumeSourceId).then(result=>{if(!active)return;if(result.code!=='OK'){setError(result.message);return;}setItemId(result.capture.id);setCapture(result.capture);setText(result.capture.text??'');setCameraRequested(false);setSituationRequested(true);}).catch(failure=>{console.error('[PACKAGE_ONSITE_CAPTURE_RESTORE_FAILED]',failure);if(active)setError(PACKAGE_ONSITE_COPY.missing);});return()=>{active=false;};},[resumeSourceId,getCapture]);
  useEffect(() => {
    if (!getCapture) return;
    let current = true, running = false;
    const closing = new AbortController();
    let cursor: { at: string; id: string | null } = { at: openedAt.current, id: null };
    const poll = async () => {
      if (running || !current) return;
      running = true;
      try {
        for (let page = 0; page < 10 && current; page += 1) {
          const query = new URLSearchParams({ since: cursor.at });
          if (cursor.id) query.set("after", cursor.id);
          const response = await fetch("/api/device-file-changes?" + query, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.any([closing.signal, AbortSignal.timeout(5_000)]) });
          if (!response.ok) throw new Error("INTAKE_LIVE_HTTP_" + response.status);
          const changes: unknown = await response.json();
          if (!Array.isArray(changes) || changes.some(change => !change || typeof change !== "object" || typeof change.id !== "string" || typeof change.itemId !== "string" || typeof change.fileId !== "string" || typeof change.at !== "string")) throw new Error("INTAKE_LIVE_RESPONSE_INVALID");
          if (!current) return;
          if (changes.some(change => change.itemId === itemId)) {
            const loaded = await getCapture(itemId);
            if (loaded.code !== "OK") throw new Error(loaded.message);
            if (current) setCapture(previous=>previous?.id===loaded.capture.id&&previous.version===loaded.capture.version?{...loaded.capture,packageContext:previous.packageContext}:loaded.capture);
          }
          if (!current) return;
          const last = changes.at(-1);
          if (last) {
            if (last.id === cursor.id && last.at === cursor.at) throw new Error("INTAKE_LIVE_CURSOR_NOT_ADVANCING");
            cursor = { id: last.id, at: last.at };
          }
          setLiveError(null);
          if (changes.length < 100) break;
        }
      } catch (cause) {
        if (!closing.signal.aborted) {
          console.error("[INTAKE_LIVE_READ_FAILED]", cause);
          if (current) setLiveError("Neue Aufnahmen konnten nicht geladen werden · der letzte Stand bleibt erhalten. Code: INTAKE_LIVE_READ_FAILED.");
        }
      } finally { running = false; }
    };
    void poll();
    const timer = setInterval(() => void poll(), 3_000);
    return () => { current = false; clearInterval(timer); closing.abort(); };
  }, [getCapture, itemId]);
  const hasCapturedContent = Boolean(capture && (capture.files.length > 0 || capture.text?.trim()));
  const hasContent = text.trim().length > 0 || hasCapturedContent || pending.length > 0 || photoRequest !== null;
  const capturedId = capture?.id;
  useEffect(() => {
    if (!getCapture || !capturedId) return;
    let active = true;
    const changed = async () => {
      try {
        const read = await getCapture(itemId);
        if (!active) return;
        if (read.code === "OK") setCapture(read.capture);
        else setError(read.message);
      } catch (cause) { console.error("[INTAKE_CAPTURE_REFRESH_FAILED]", cause); if (active) setError("Zuordnung konnte nicht erneut gelesen werden · Original bleibt erhalten. Code: INTAKE_CAPTURE_REFRESH_FAILED."); }
    };
    window.addEventListener("kreile:intake-changed", changed);
    return () => { active = false; window.removeEventListener("kreile:intake-changed", changed); };
  }, [getCapture, itemId, capturedId]);
  const savedMessage = ports.canReadMails ? "Gespeichert · wartet unter Nachrichten › Zuordnen" : "Gespeichert · Büro ordnet zu";

  useEffect(() => {
    if (mode || !getCreateContext) return;
    let current = true;
    void getCreateContext().then(result => {
      if (!current) return;
      if (result.code !== "OK") { setContextError(result.message); return; }
      setCreateContext(result.context);
      setContextError(null);
    }).catch(cause => {
      console.error("[INTAKE_CREATE_CONTEXT_READ_FAILED]", cause);
      if (current) setContextError("Kontext konnte nicht geladen werden. Code: INTAKE_CREATE_CONTEXT_READ_FAILED.");
    }).finally(() => { if (current) setContextLoading(false); });
    return () => { current = false; };
  }, [mode, getCreateContext, contextAttempt]);

  useEffect(() => {
    if (!deviceRequest || handoverToken === undefined || handoverToken === null) return;
    let current = true;
    void deviceRequest({ command: "accept", token: handoverToken, deviceId: getIntakeDeviceId() }).then(async result => {
      if (!current) return;
      if (result.code !== "OK" || !result.requests[0]) { setError(result.code === "OK" ? "Foto-Anfrage fehlt." : result.message); return; }
      const request = result.requests[0]; setPhotoRequest(request); setItemId(request.itemId); setReceiving(true);
      if (getCapture) { const loaded = await getCapture(request.itemId); if (current && loaded.code === "OK") setCapture(loaded.capture); }
    }).catch(cause => { console.error("[INTAKE_HANDOVER_ACCEPT_FAILED]", cause); if (current) setError("Foto-Anfrage konnte nicht geöffnet werden. Code: INTAKE_HANDOVER_ACCEPT_FAILED."); });
    return () => { current = false; };
  }, [handoverToken, deviceRequest, getCapture]);
  useEffect(() => {
    if (!deviceRequest) return;
    let current = true, running = false;
    const refresh = async () => {
      if (running || !current) return;
      running = true;
      try {
        const result = await deviceRequest({ command: "refresh", ...(photoRequestId ? { requestId: photoRequestId } : {}) });
        if (!current) return;
        if (result.code !== "OK") { setError(result.message); return; }
        if (photoRequestId) {
          const updated = result.requests.find(request => request.id === photoRequestId);
          if (updated) {
            setPhotoRequest(updated);
            if (updated.status === "abgelaufen") { setError("Übergabe abgelaufen"); setQrImage(null); setQrLink(null); }
          }
        } else setPendingRequests(result.requests);
      } catch (cause) { console.error("[INTAKE_DEVICE_REFRESH_FAILED]", cause); if (current) setError("Foto-Anfragen konnten nicht geladen werden. Code: INTAKE_DEVICE_REFRESH_FAILED."); }
      finally { running = false; }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 3_000);
    return () => { current = false; clearInterval(timer); };
  }, [deviceRequest, photoRequestId]);

  const requestPhotos = async () => {
    if (!deviceRequest || deviceInFlight.current) return;
    deviceInFlight.current = true; setDeviceWorking(true); setError(null);
    try {
      const result = await deviceRequest({ command: "request", itemId });
      if (result.code !== "OK" || !result.requests[0]) { setError(result.code === "OK" ? "Foto-Anfrage fehlt." : result.message); return; }
      setPhotoRequest(result.requests[0]);
      if (result.token) { const link = location.origin + "/rein#uebergabe:" + result.token; setQrLink(link); setQrImage(await QRCode.toDataURL(link, { width: 216, margin: 1 })); }
    } catch (cause) { console.error("[INTAKE_PHOTOS_REQUEST_FAILED]", cause); setError("Foto-Anfrage konnte nicht angelegt werden. Code: INTAKE_PHOTOS_REQUEST_FAILED."); }
    finally { deviceInFlight.current = false; setDeviceWorking(false); }
  };
  const acceptRequest = async (requestId: string) => {
    if (!deviceRequest || deviceInFlight.current) return;
    deviceInFlight.current = true; setDeviceWorking(true);
    try {
      const result = await deviceRequest({ command: "accept", requestId, deviceId: getIntakeDeviceId() });
      if (result.code !== "OK" || !result.requests[0]) { setError(result.code === "OK" ? "Foto-Anfrage fehlt." : result.message); return; }
      const request = result.requests[0]; setPhotoRequest(request); setItemId(request.itemId); setReceiving(true); setPendingRequests([]);
      if (getCapture) { const loaded = await getCapture(request.itemId); if (loaded.code === "OK") setCapture(loaded.capture); else if (loaded.code !== "NOT_FOUND") setError(loaded.message); }
    } catch (cause) { console.error("[INTAKE_DEVICE_ACCEPT_FAILED]", cause); setError("Foto-Anfrage konnte nicht angenommen werden. Code: INTAKE_DEVICE_ACCEPT_FAILED."); }
    finally { deviceInFlight.current = false; setDeviceWorking(false); }
  };
  const finishPhotos = async (reason: "fertig" | "abgebrochen") => {
    if (!deviceRequest || !photoRequest || deviceInFlight.current || busy || pending.length) return;
    deviceInFlight.current = true; setDeviceWorking(true);
    try {
      const result = await deviceRequest({ command: "end", requestId: photoRequest.id, deviceId: getIntakeDeviceId(), reason });
      if (result.code !== "OK" || !result.requests[0]) { setError(result.code === "OK" ? "Foto-Anfrage fehlt." : result.message); return; }
      if (receiving) {
        const count = result.requests[0].photoCount;
        onClose(count > 0 ? count + " Fotos an den PC gesendet" : undefined);
      }
      else { setPhotoRequest(null); setQrImage(null); setQrLink(null); }
    } catch (cause) { console.error("[INTAKE_DEVICE_FINISH_FAILED]", cause); setError("Übergabe konnte nicht beendet werden. Code: INTAKE_DEVICE_FINISH_FAILED."); }
    finally { deviceInFlight.current = false; setDeviceWorking(false); }
  };

  useEffect(() => {
    if (!text.trim()) return;
    let current = true;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      if (!readCaptureNote) {
        setNoteRead({ status: "failed", message: INTAKE_CAPTURE_VIEW_COPY.readerMissing, manual: true });
        return;
      }
      setNoteRead({ status: "reading" });
      const unavailable = () => setNoteRead({ status: "failed", message: INTAKE_CAPTURE_VIEW_COPY.readerUnavailable });
      deadline = setTimeout(() => { current = false; unavailable(); }, READ_TIMEOUT_MS);
      void (async () => {
        try {
          const result = await readCaptureNote(text);
          if (!current) return;
          clearTimeout(deadline);
          if (result.code !== "OK") { setNoteRead({ status: "failed", message: result.message }); return; }
          setNoteRead({ status: "ready", data: result.data, customers: [] });
          // Namensvorschläge ergänzen das Leseergebnis, sobald die Kundensuche antwortet.
          void findNoteCustomers(text).then(matched => {
            if (!current) return;
            if (matched.code !== "OK") { setError(matched.message); return; }
            setNoteRead({ status: "ready", data: result.data, customers: matched.customers.map(customer => ({ id: customer.id, name: customer.companyName ?? customer.name })) });
          }).catch(() => { if (current) setError(INTAKE_CAPTURE_VIEW_COPY.customerSearchUnavailable); });
        } catch {
          if (current) unavailable();
        } finally {
          clearTimeout(deadline);
        }
      })();
    }, 400);
    return () => { current = false; clearTimeout(timer); clearTimeout(deadline); };
  }, [text, readAttempt, readCaptureNote]);

  const saveNote = useCallback(async (): Promise<IntakeCapture | null> => {
    if (!text.trim()) return capture;
    if (!scope) { setError("Lokale Aufnahme wird noch vorbereitet."); return null; }
    const key = JSON.stringify([text, concerns.filter(value => !dismissed.includes(value.id)).map(value => value.id)]);
    const savingStand = textstand.current;
    await pendingNoteWrites.current;
    if (lastSaved.current === key && savedCapture.current) {
      try { await acknowledgePendingOriginal(scope, itemId, savingStand,savedCapture.current.takeovers); }
      catch (cause) { console.error("[INTAKE_NOTE_LOCAL_ACK_FAILED]", cause); setError("Notiz ist auf dem Server gespeichert · lokale Bestätigung fehlgeschlagen. Bitte erneut prüfen. Code: INTAKE_NOTE_LOCAL_ACK_FAILED."); return null; }
      return savedCapture.current;
    }
    if (!saveCaptureNote) { setError("Speichern ist nicht verbunden. Code: INTAKE_NOTE_WRITE_PORT_UNAVAILABLE."); return null; }
    const pendingOriginal=(await readPendingOriginals(scope)).find(original=>original.id===itemId&&original.kind==='note');
    const noteInput={ itemId, textstand: savingStand, text, ...(createContext ? { context: { customerId: createContext.customerId } } : {}),...(pendingOriginal?.takeover?{takeover:pendingOriginal.takeover,deviceCapturedAt:pendingOriginal.deviceCapturedAt,expectedVersion:pendingOriginal.kind==='note'?pendingOriginal.expectedVersion:undefined}:{}),concerns: concerns.filter(value => !dismissed.includes(value.id)).map(value => value.id) };
    const result=pendingOriginal?.takeover?await saveCaptureNote(noteInput,scope):await saveCaptureNote(noteInput);
    if (result.code !== "OK") { setError(result.message); return null; }
    setCapture(result.capture); savedCapture.current = result.capture; lastSaved.current = key;
    try { await acknowledgePendingOriginal(scope, itemId, savingStand,result.capture.takeovers); }
    catch (cause) { console.error("[INTAKE_NOTE_LOCAL_ACK_FAILED]", cause); setError("Notiz ist auf dem Server gespeichert · lokale Bestätigung fehlgeschlagen. Bitte erneut prüfen. Code: INTAKE_NOTE_LOCAL_ACK_FAILED."); return null; }
    return result.capture;
  }, [text,capture,scope,concerns,dismissed,itemId,saveCaptureNote,createContext]);
  const upload = async (files: PendingFile[]) => {
    if (inFlight.current) return;
    if (!scope || !ports.prepareCaptureFile || !ports.finishCaptureFile) { setError("Dateiübertragung ist nicht verbunden. Code: INTAKE_UPLOAD_PORT_UNAVAILABLE."); return; }
    inFlight.current = true; setBusy(true); setError(null); setPending(files); setAutomaticRetry(true);
    setProgress({ done: 0, total: files.length });
    const remaining = [...files];
    try {
      for (const entry of files) {
        const bytes = await entry.file.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        await retainPendingOriginal(scope, { id: entry.id, itemId: entry.itemId, kind: "file", file: entry.file, captureOrigin: entry.captureOrigin, deviceId:getIntakeDeviceId() });
        const fileInput={ itemId: entry.itemId, fileId: entry.id, name: entry.file.name, mime: entry.file.type || "application/octet-stream", bytes: entry.file.size, sha256, deviceId: getIntakeDeviceId(), captureOrigin: entry.captureOrigin,...(entry.takeover?{takeover:entry.takeover,deviceCapturedAt:entry.deviceCapturedAt}:{}) };
        const grant=entry.takeover?await ports.prepareCaptureFile(fileInput,scope):await ports.prepareCaptureFile(fileInput);
        if (grant.code !== "OK") { setAutomaticRetry(grant.code === "UNAVAILABLE"); setError(grant.message); return; }
        if (grant.upload) {
          const result = await uploadIntakeOriginal(grant.upload, entry.file);
          // An interrupted retry can meet the already stored immutable hash. The server verifies it.
          if (!result.ok) console.error("[INTAKE_FILE_UPLOAD_REQUIRES_VERIFICATION]", { code: "UNCONFIRMED" });
        }
        const finished=entry.takeover?await ports.finishCaptureFile(entry.id,scope):await ports.finishCaptureFile(entry.id);
        if (finished.code !== "OK") { setAutomaticRetry(finished.code === "UNAVAILABLE"); setError(finished.message); return; }
        setCapture(finished.capture);
        setItemId(finished.capture.id);
        try { await acknowledgePendingOriginal(scope, entry.id,undefined,finished.capture.takeovers); }
        catch (cause) { console.error("[INTAKE_FILE_LOCAL_ACK_FAILED]", cause); setError("Original ist auf dem Server gesichert · lokale Bestätigung fehlgeschlagen. Bitte erneut übertragen. Code: INTAKE_FILE_LOCAL_ACK_FAILED."); return; }
        remaining.shift(); setPending([...remaining]);
        setProgress({ done: files.length - remaining.length, total: files.length });
      }
    } catch (cause) {
      console.error("[INTAKE_FILE_UPLOAD_FAILED]", { name: cause instanceof Error ? cause.name : "UnknownError" });
      setError("Übertragung unterbrochen · erneut versuchen. Dateien und Kennungen bleiben erhalten. Code: INTAKE_FILE_UPLOAD_FAILED.");
    } finally { inFlight.current = false; setBusy(false); }
  };
  const chooseFiles = (list: FileList | File[] | null, fromCamera = false) => {
    if (!list || !list.length) return;
    if (blockedReceiver) { setError("Foto-Anfrage wird noch geöffnet · Dateien danach erneut wählen."); return; }
    if (inFlight.current) { setError("Eine Übertragung läuft bereits · weitere Dateien bitte danach wählen."); return; }
    const files = Array.from(list);
    if (files.some(file => file.size < 1 || file.size > 150 * 1024 * 1024)) { setError("Dateien müssen 1 Byte bis 150 MB groß sein."); return; }
    if (mode === "eingangsfoto" && files.some(file => !["image/jpeg","image/png","image/heic","image/webp"].includes(file.type.toLowerCase()))) { setError("Eingangsfoto benötigt JPG, PNG, HEIC oder WEBP."); return; }
    const captureOrigin = mode === "eingangsfoto" ? "warenfoto" as const : "dokument" as const;
    const entries = files.map(file => ({ file, id: crypto.randomUUID(), itemId, captureOrigin }));
    localInput.current = true;setHidePreviousResult(false);
    if (fromCamera) setCameraPreview(preview => preview ? { ...preview, id: entries[0].id } : null);
    setCameraRequested(false);
    setPending(entries);
    if (scope) void upload(entries);
  };
  async function fotografiereEingang(source: HTMLVideoElement | null): Promise<File> {
    if (!source || source.readyState < 2 || !source.videoWidth || !source.videoHeight) {
      throw Error("Kamera ist noch nicht bereit · bitte kurz warten.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) throw Error("Foto konnte nicht aufgenommen werden. Code: INTAKE_CAMERA_CANVAS_UNAVAILABLE.");
    context.drawImage(source, 0, 0);
    // Show a small copy of the same frame before encoding the full original.
    const preview = document.createElement("canvas");
    const scale = 160 / Math.max(canvas.width, canvas.height);
    preview.width = Math.max(1, Math.round(canvas.width * scale));
    preview.height = Math.max(1, Math.round(canvas.height * scale));
    const previewContext = preview.getContext("2d");
    if (previewContext) {
      previewContext.drawImage(canvas, 0, 0, preview.width, preview.height);
      setHidePreviousResult(false);
      setCameraPreview({ id: null, url: preview.toDataURL("image/jpeg", 0.8) });
    }
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) {
      setCameraPreview(null);
      throw Error("Foto konnte nicht gesichert werden. Code: INTAKE_CAMERA_BLOB_UNAVAILABLE.");
    }
    return new File([blob], "Foto-" + new Date().toISOString().replace(/[:.]/g, "-") + ".jpg", {
      type: "image/jpeg", lastModified: Date.now(),
    });
  }
  const close = useCallback(async () => {
    if (inFlight.current || deviceWorking) { setCloseRequested(true); return; }
    inFlight.current = true; setBusy(true);
    try {
      if (pending.length) { setCloseRequested(true); setError("Übertragung ist noch offen · das Fenster schließt nach der Bestätigung."); return; }
      const saved = await saveNote();
      if (text.trim() && !saved) return;
      if(mode&&(saved??capture)){
        if(!discardCapture){setError("Kennzeichnung ist nicht verbunden. Code: INTAKE_DISCARD_PORT_UNAVAILABLE.");return;}
        const original=saved??capture!;
        const discarded=await discardCapture({itemId:original.id,version:original.version,clientEventId:discardKey.current});
        if(discarded.code!=="OK"){setError(discarded.message);return;}
      }
      let hasSavedContent = Boolean(saved?.text?.trim() || capture?.text?.trim()
        || capture?.files.some(file => file.secured));
      if (deviceRequest && photoRequest) {
        const ended = await deviceRequest({ command: "end", requestId: photoRequest.id, deviceId: getIntakeDeviceId(), reason: receiving ? "abgebrochen" : "geschlossen" });
        if (ended.code !== "OK") { setError(ended.message); return; }
        hasSavedContent ||= ended.requests.some(request => request.id === photoRequest.id && request.photoCount > 0);
      }
      onClose(!mode && hasSavedContent ? savedMessage : undefined);
    } catch (cause) {
      console.error("[INTAKE_CAPTURE_CLOSE_FAILED]", { name: cause instanceof Error ? cause.name : "UnknownError" });
      setError("Speichern fehlgeschlagen · alle Eingaben sind noch da. Code: INTAKE_CAPTURE_CLOSE_FAILED.");
    } finally { inFlight.current = false; setBusy(false); }
  }, [deviceWorking,pending.length,saveNote,text,deviceRequest,photoRequest,receiving,onClose,savedMessage,mode,capture,discardCapture]);
  useEffect(() => {
    if (!closeRequested || busy || deviceWorking || inFlight.current || pending.length) return;
    setCloseRequested(false);
    void close();
  }, [closeRequested,busy,deviceWorking,pending.length,close]);
  useEffect(() => {
    let current = true;
    let retry: number | undefined;
    if (!getCaptureScope) return;
    const initialize = async () => { for (let attempt=0;attempt<3&&current;attempt+=1) { try {
      const knownScope=await readWithDeviceFallback(async()=>{const result=await getCaptureScope();if(result.code!=='OK')throw Error('INTAKE_PENDING_SCOPE_UNAVAILABLE');return result.scope;},async()=>{if(!ports.offlineScope)throw Error('INTAKE_PENDING_SCOPE_UNAVAILABLE');return ports.offlineScope;},!!ports.offlineScope);
      const originals = (await readPendingOriginals(knownScope)).filter(original =>
        (original.kind !== "file" || (!original.context && !original.kontext))
        && (!resumePendingId || original.itemId === resumePendingId));
      if (current) {
        setScope(knownScope);
        setError(message=>message?.includes("INTAKE_PENDING_RESUME_FAILED")||message?.includes("Lokale Sicherung wird vorbereitet")?null:message);
      }
      if (!current) return;
      if (earlyNote.current?.text.trim()) {
        const note = earlyNote.current;
        await retainPendingOriginal(knownScope,{id:itemId,itemId,kind:"note",text:note.text,textstand:note.stand,dismissed:note.dismissed});
      }
      if(!originals.length&&resumePendingId&&getCapture){const saved=await getCapture(resumePendingId);if(current&&saved.code==='OK'){setItemId(saved.capture.id);setCapture(saved.capture);setText(saved.capture.text??'');setCameraRequested(false);}return;}
      if (!originals.length || handoverToken || localInput.current) return;
      const firstId = originals[0].itemId;
      setItemId(firstId);
      const note = originals.find(original => original.kind === "note" && original.itemId === firstId);
      if (note?.kind === "note") { setText(note.text); setDismissed(note.dismissed); textstand.current = note.textstand; }
      const files = originals.filter(original => original.kind === "file" && original.itemId === firstId).map(original => ({ id: original.id, itemId: original.itemId, file: (original as Extract<typeof original, { kind: "file" }>).file, captureOrigin: (original as Extract<typeof original, { kind: "file" }>).captureOrigin ?? "dokument" as const,...(original.takeover?{takeover:original.takeover,deviceCapturedAt:original.deviceCapturedAt}:{}) }));
      if (files.length) setPending(files);
      return;
    } catch(cause) {
      console.error("[INTAKE_PENDING_RESUME_FAILED]",cause);
      if(current)setError("Lokale Aufnahmen werden vorbereitet · ausgewählte Dateien bleiben hier erhalten. Code: INTAKE_PENDING_RESUME_FAILED.");
      if(attempt<2&&current)await new Promise<void>(resolve=>{retry=window.setTimeout(resolve,1_000);});
    } } };
    void initialize();
    return () => { current = false; if(retry!==undefined)clearTimeout(retry); };
  }, [getCaptureScope, handoverToken, itemId,resumePendingId,getCapture,ports.offlineScope]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (pending.length || text.trim() && lastSaved.current !== JSON.stringify([text, concerns.filter(value => !dismissed.includes(value.id)).map(value => value.id)])) { event.preventDefault(); event.returnValue = ""; } };
    const resume = () => { if (readServerReachability()&&pending.length && !inFlight.current) void upload(pending); };
    window.addEventListener("beforeunload", warn); const unsubscribe=subscribeServerReachability(resume);
    const retry = pending.length && !busy && automaticRetry && scope
      ? setTimeout(() => { if (readServerReachability() && !inFlight.current) void upload(pending); }, 1_000) : null;
    return () => { if (retry !== null) clearTimeout(retry); window.removeEventListener("beforeunload", warn); unsubscribe(); };
  });
  const changeText = (value: string) => {
    localInput.current = true;
    setSituationRequested(false);
    setText(value); textstand.current = crypto.randomUUID(); setDismissed([]); setError(null);
    setNoteRead(null);
    const stand = textstand.current;
    earlyNote.current = { text:value,stand,dismissed:[] };
    if (!scope) { setError("Lokale Sicherung wird vorbereitet · Text bleibt erhalten."); return; }
    pendingNoteWrites.current = pendingNoteWrites.current.then(() => value.trim()
      ? retainPendingOriginal(scope, { id: itemId, itemId, kind: "note", text: value, textstand: stand, dismissed: [],expectedVersion:capture?.id===itemId?capture.version:0,...(createContext?{context:{customerId:createContext.customerId}}:{}) })
      : acknowledgePendingOriginal(scope, itemId))
      .catch(cause => { console.error("[INTAKE_PENDING_NOTE_FAILED]", cause); setError("Text bleibt hier erhalten, die lokale Sicherung ist nicht verfügbar. Bitte Lesen. Code: INTAKE_PENDING_NOTE_FAILED."); });
  };
  const toggleDictation=()=>{
    if(dictating){speech.current?.stop();return;}
    const Speech=(window as typeof window&{SpeechRecognition?:SpeechRecognitionConstructor;webkitSpeechRecognition?:SpeechRecognitionConstructor}).SpeechRecognition
      ??(window as typeof window&{webkitSpeechRecognition?:SpeechRecognitionConstructor}).webkitSpeechRecognition;
    if(!Speech){setError('Diktat wird von diesem Browser nicht unterstützt.');return;}
    const recognition=new Speech();speech.current=recognition;recognition.continuous=true;recognition.interimResults=false;recognition.lang='de-DE';
    recognition.onresult=event=>{let spoken='';for(let index=event.resultIndex;index<event.results.length;index+=1)spoken+=event.results[index][0]?.transcript??'';if(spoken.trim())changeText([text.trim(),spoken.trim()].filter(Boolean).join(' '));};
    recognition.onend=()=>{setDictating(false);speech.current=null;};recognition.onerror=()=>{setDictating(false);speech.current=null;setError('Diktat konnte nicht gelesen werden. Die bisherige Notiz bleibt erhalten.');};
    setDictating(true);recognition.start();
  };
  useEffect(()=>()=>{speech.current?.stop();speech.current=null;},[]);
  const dismissConcern = (id: string) => {
    const next = [...dismissed, id]; const stand = crypto.randomUUID();
    setDismissed(next); textstand.current = stand;
    localInput.current = true; earlyNote.current = {text,stand,dismissed:next};
    if (!scope) return;
    pendingNoteWrites.current = pendingNoteWrites.current.then(() => retainPendingOriginal(scope, { id: itemId, itemId, kind: "note", text, textstand: stand, dismissed: next,expectedVersion:capture?.id===itemId?capture.version:0,...(createContext?{context:{customerId:createContext.customerId}}:{}) }))
      .catch(cause => { console.error("[INTAKE_PENDING_CONCERN_FAILED]", cause); setError("Auswahl konnte lokal nicht gesichert werden. Bitte Lesen. Code: INTAKE_PENDING_CONCERN_FAILED."); });
  };
  const modeTitle = receiving || photoRequest ? "Fotos für den PC" : mode ? { eingang: "Zettel lesen · für die Erfassung", eingangsfoto: "Eingangsfoto aufnehmen", visitenkarte: "Visitenkarte lesen", datei: "Datei lesen · für die Erfassung" }[mode] : undefined;
  const failedFile = capture?.files.some(file => file.status === "fehler") === true;
  const firstOriginal = capture?.files.find(file => file.secured === true);
  const photoSaved = Boolean(cameraPreview && capture?.files.some(file => file.id === cameraPreview.id && file.secured === true));
  const photoPending = Boolean(cameraPreview && pending.some(file => file.id === cameraPreview.id));
  const showCamera = cameraAvailable && cameraRequested && !blockedReceiver;
  const recognizedKind = capture?.recognition?.kind ?? (capture?.text ? "notiz" : "unklar");
  const kindNames = { ware: "Ware", anfrage: "Anfrage oder Bestellung", rechnung: "Rechnung (Lieferant)", dokument: "Dokument", kontakt: "Kontakt", notiz: "Notiz", unklar: "unklar" };
  const openObject = (target: "mailein" | "original" | "ware" | "rechnungein" | "kvware" | "kv-vorbereiten", arg: string) => {
    if (!ports.openCaptureObject) { setError("Diese Ansicht ist in diesem Stand noch nicht verbunden · Code: INTAKE_CAPTURE_TARGET_UNAVAILABLE."); return; }
    if (!ports.openCaptureObject(target, arg)) {
      setError("Die angeforderte Ansicht konnte nicht geöffnet werden · Original und Eingaben bleiben erhalten. Code: INTAKE_CAPTURE_TARGET_UNAVAILABLE.");
      console.error("[INTAKE_CAPTURE_TARGET_UNAVAILABLE]", { target });
    } else if (target === "ware" || target === "rechnungein" || target === "kvware") onClose();
  };
  const assign = async () => {
    try { const saved = await saveNote(); if (saved) openObject("mailein", saved.id + "#rein"); }
    catch (cause) { console.error("[INTAKE_CAPTURE_ASSIGN_OPEN_FAILED]", cause); setError("Zuordnung konnte nicht geöffnet werden · Eingaben bleiben erhalten. Code: INTAKE_CAPTURE_ASSIGN_OPEN_FAILED."); }
  };
  const choosePackageCustomer=async(customerId:string)=>{
    if(inFlight.current||!capture||capture.customerId)return;
    if(!ports.assignCaptureCustomer||!getCapture){setError(PACKAGE_ASSIGN_COPY.notConnected);return;}
    const key=capture.id+':'+capture.version+':'+customerId;if(!packageAssignKeys.current.has(key))packageAssignKeys.current.set(key,crypto.randomUUID());
    inFlight.current=true;setBusy(true);setError(null);
    try{const assigned=await ports.assignCaptureCustomer({itemId:capture.id,version:capture.version,clientEventId:packageAssignKeys.current.get(key)!,customerId,mode:'manual'});
      if(assigned.code!=='OK'){setError(assigned.code==='CONFLICT'?PACKAGE_ASSIGN_COPY.changed:PACKAGE_ASSIGN_COPY.failed);return;}
      const refreshed=await getCapture(capture.id);if(refreshed.code!=='OK'){setError(refreshed.message);return;}setCapture(refreshed.capture);
    }catch(cause){console.error('[PACKAGE_CUSTOMER_ASSIGN_FAILED]',cause);setError(PACKAGE_ASSIGN_COPY.failed);}finally{inFlight.current=false;setBusy(false);}
  };
  const openIntakeTask=(itemId:string)=>{
    const taskRequest={reference:{type:"eingang",id:itemId},kind:"aufgabe",itemId};
    const opened=!window.dispatchEvent(new CustomEvent("kreile:oeffne",{cancelable:true,detail:{ziel:"aufgabe",taskRequest}}));
    if(!opened){
      console.error("[INTAKE_TASK_TARGET_UNAVAILABLE]");
      setError("Aufgabe konnte nicht geöffnet werden · Code: INTAKE_TASK_TARGET_UNAVAILABLE.");
    }
  };
  const runProposal=async(option:EingangVorschlagOption)=>{
    if(inFlight.current||!capture||!proposalKey||!runCaptureProposal||!getCapture)return;
    inFlight.current=true;setBusy(true);setError(null);
    const clientEventId=proposalKeys.current.get(option.vorschlagId)??crypto.randomUUID();
    proposalKeys.current.set(option.vorschlagId,clientEventId);
    try{
      const result=await runCaptureProposal({itemId:capture.id,vorschlagId:option.vorschlagId,clientEventId});
      if(result.code==='OK'&&result.oeffne==='kv-vorbereiten'){openObject(result.oeffne,capture.id);return;}
      if(result.code==='OK'&&result.oeffne==='aufgabe'){openIntakeTask(capture.id);return;}
      if(result.code!=='OK'){setError(result.message);if(result.code!=='CONFLICT')return;}
      const fresh=await getCapture(capture.id);
      if(fresh.code!=='OK'){setError(fresh.message);return;}
      if(fresh.capture.id!==capture.id){setError(EINGANG_VORSCHLAG_COPY.veraltet);return;}
      setCapture(fresh.capture);savedCapture.current=fresh.capture;
      if(result.vorschlag)setProposal({key:fresh.capture.id+':'+fresh.capture.version,value:result.vorschlag});
    }catch(cause){console.error('[INTAKE_PROPOSAL_RUN_FAILED]',cause);setError(EINGANG_VORSCHLAG_COPY.veraltet);}
    finally{inFlight.current=false;setBusy(false);}
  };
  const choice=proposal?.key===proposalKey?proposal.value:null;
  const executable=choice?.haupt&&runCaptureProposal&&getCapture?choice.haupt:null;
  const proposalAction=executable?<div><p>{executable.satz}</p><Button art="primaer" text={executable.knopf} disabled={busy} onClick={()=>void runProposal(executable)}/></div>
    :choice?.frage&&runCaptureProposal&&getCapture?<div><p>{choice.frage.satz}</p>{choice.frage.kandidaten.map(option=><div key={option.vorschlagId}>
       <Button text={[option.kunde, option.ort].filter(Boolean).join(" · ")} disabled={busy} onClick={()=>void runProposal(option)}/><p>{option.grund}</p></div>)}
       {!choice.frage.kandidaten.length?<Button art="primaer" text="Kunde suchen" disabled={busy} onClick={()=>void assign()}/>:null}
     </div>
    :null;
  const showSituation=Boolean(!mode&&!receiving&&capture&&hasCapturedContent&&!showCamera&&!hidePreviousResult&&
    (choice?.haupt||capture.files.some(file=>file.secured===true)||
      situationRequested&&Boolean(capture.recognition?.text.trim())&&!["notiz","unklar"].includes(capture.recognition?.kind??"unklar")));
  const readSituation=async()=>{if(inFlight.current)return;inFlight.current=true;setBusy(true);try{const saved=await saveNote();if(saved){setCameraRequested(false);setSituationRequested(true);setHidePreviousResult(false);}}catch(cause){console.error("[INTAKE_NOTE_SAVE_FAILED]",cause);setError("Speichern fehlgeschlagen · Text bleibt erhalten. Code: INTAKE_NOTE_SAVE_FAILED.");}finally{inFlight.current=false;setBusy(false);}};
  const canPrepareQuote = ports.canCreateQuote && capture?.openConcerns?.includes("kv_anfrage")
    && Boolean(capture.recognition?.text.trim()) && (capture.recognition?.text.length ?? 0) <= 6000;
  const resultMain = capture && hasCapturedContent && !mode && !receiving && !busy && !showCamera && !hidePreviousResult ? recognizedKind === "anfrage" ?
    canPrepareQuote
      ? <Button data-spec-id="rein.erfassen-aus-eingang" art="primaer" text="KV vorbereiten" onClick={() => openObject("kv-vorbereiten", capture.id)} />
      : <Button data-spec-id="rein.erfassen-aus-eingang" art="primaer" text={CAPTURE_COPY.order} onClick={() => onOrder(capture.customerId ?? undefined, capture)} />
    : recognizedKind === "kontakt" ? <Button data-spec-id="rein.kontakt-anlegen" art="primaer" text={CAPTURE_COPY.customer} onClick={() => { const reason = onCustomer(capture); if (reason) setError(reason); }} />
    : recognizedKind === "rechnung" ? ports.canManageMoney ? <Button data-spec-id="rein.rechnung-pruefen" art="primaer" text={CAPTURE_COPY.invoice} onClick={() => openObject("rechnungein", capture.id)} />
      : <Button data-spec-id="rein.fuers-buero" art="primaer" text={CAPTURE_COPY.office} onClick={() => onClose("Gespeichert · Büro prüft")} />
    : recognizedKind === "ware" && capture.expectedOrders?.length === 1 && capture.customerId === capture.expectedOrders[0].customerId ?
      <Button data-spec-id="rein.ware-annehmen-kunde" art="primaer" text={"Ware annehmen · " + capture.expectedOrders[0].number} onClick={() => openObject("ware", capture.expectedOrders![0].id + "#" + capture.id)} />
    : null : null;
  const anotherPage = () => { setCameraRequested(true); setHidePreviousResult(true); };
  const finishReading = async () => {
    if (inFlight.current || !capture || !getCapture) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const read = await getCapture(capture.id);
      if (read.code !== "OK") { setError(read.message); return; }
      setCapture(read.capture); setCameraRequested(false); setHidePreviousResult(false);
    } catch (cause) { console.error("[INTAKE_CAPTURE_FINAL_READ_FAILED]", cause); setError("Das Ergebnis konnte nicht erneut gelesen werden · Originale bleiben erhalten. Code: INTAKE_CAPTURE_FINAL_READ_FAILED."); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const adopt = () => {
    if (capture && !busy) onAdopt?.(capture, mode === "eingangsfoto" ? "Eingangsfoto übernommen" : failedFile ? "Als Dokument übernommen · ohne Vorschläge" : "Übernommen · erkannt markiert");
  };
  const photoAction=()=>{if(cameraAvailable)setCameraRequested(true);else if(deviceRequest)void requestPhotos();else input.current?.click();};
  const resting = !mode && !receiving && !hasContent && !cameraRequested && !contextError && !createContext && !error && !liveError;
  const dictationAvailable=typeof window!=='undefined'&&Boolean((window as typeof window&{SpeechRecognition?:SpeechRecognitionConstructor;webkitSpeechRecognition?:SpeechRecognitionConstructor}).SpeechRecognition??(window as typeof window&{webkitSpeechRecognition?:SpeechRecognitionConstructor}).webkitSpeechRecognition);
  const notizfeld = <div className={styles.noteBox}>
            <div className={styles.topline}>
              <label htmlFor="intake-note">{INTAKE_CAPTURE_VIEW_COPY.note}</label>
              {text.trim() && noteRead?.status !== "failed" ? <Button data-spec-id="rein.notiz-lesen" text="Lesen" disabled={busy || !scope} onClick={() => void readSituation()}/> : null}
            </div>
            <Textfeld id="intake-note" data-spec-id="rein.notiz" aria-label={INTAKE_CAPTURE_VIEW_COPY.noteAria} enterKeyHint="done" rows={3} maxLength={20_000} placeholder={INTAKE_CAPTURE_VIEW_COPY.notePlaceholder} value={text}
              onChange={event => changeText(event.target.value)} onKeyDown={event => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (text.trim() && scope && !busy && noteRead?.status !== "failed") void readSituation();
              }}/>
          </div>;
  return <div className={styles.scope} data-intake-resting={resting || undefined}><Dialog titel={INTAKE_CAPTURE_VIEW_COPY.title} unterzeile={modeTitle} kopfSymbol={<span className={styles.brand}>{INTAKE_CAPTURE_VIEW_COPY.brand}</span>}
    kopfAktionen={process.env.NODE_ENV!=='production'&&!mode?<span className={styles.environment}>{INTAKE_CAPTURE_VIEW_COPY.environment}</span>:null}
    groesse="breit" dataSpecId="eingang" schliessenText={INTAKE_CAPTURE_VIEW_COPY.close} schliessenSpecId="rein.schliessen" onSchliessen={() => void close()} vorSchliessen={() => { void close(); return false; }}
    fuss={<div className={styles.footer}>
      {!showSituation && !showCamera ? <div className={styles.captureActions}>
        <button type="button" data-spec-id="rein.diktat" aria-pressed={dictating} disabled={!dictationAvailable||busy} onClick={toggleDictation} title={dictationAvailable?INTAKE_CAPTURE_VIEW_COPY.dictateTitle:INTAKE_CAPTURE_VIEW_COPY.dictateUnavailable}><span className={styles.dockKey}><Mic aria-hidden="true"/></span><span>{dictating?INTAKE_CAPTURE_VIEW_COPY.dictateStop:INTAKE_CAPTURE_VIEW_COPY.dictate}</span></button>
        <button type="button" className={styles.photoAction} data-spec-id="rein.foto" aria-label={INTAKE_CAPTURE_VIEW_COPY.photoTitle} title={INTAKE_CAPTURE_VIEW_COPY.photoTitle} disabled={busy||blockedReceiver||deviceWorking} onClick={photoAction}><span className={styles.dockKey}><Icon name="camera"/></span><span>{busy?INTAKE_CAPTURE_VIEW_COPY.saving:INTAKE_CAPTURE_VIEW_COPY.photo}</span></button>
      </div>:null}
      <div className={styles.secondaryActions}>
      {!showSituation?<>
      {receiving ? <Button data-spec-id="rein.handy-fertig" art={showCamera ? "leise" : "erledigen"} text={CAPTURE_COPY.done} disabled={busy || deviceWorking || pending.length > 0} onClick={() => void finishPhotos("fertig")} />
        : mode && capture && hasCapturedContent && !showCamera && !hidePreviousResult ? <Button data-spec-id={failedFile ? "rein.als-dokument" : "rein.uebernehmen"} art="erledigen" text={failedFile ? "Als Dokument übernehmen" : "Übernehmen"} disabled={busy} onClick={adopt} />
          : !mode && hasContent ? <Button data-spec-id="rein.spaeter-zuordnen" text={CAPTURE_COPY.later} disabled={busy} onClick={() => void close()} /> : null}
      {proposalAction??resultMain}
      {firstOriginal && !showCamera && !receiving ? <Button data-spec-id="rein.original" art="leise" text={CAPTURE_COPY.original} title={firstOriginal.name}
        onClick={() => openObject("original", capture!.id + "#" + firstOriginal.id)} /> : null}
      {!mode && !receiving && hasContent && (!capture || ["anfrage", "kontakt", "rechnung", "ware"].includes(recognizedKind)) ?
        <Button data-spec-id="rein.wem-gehoert" art="leise" text={CAPTURE_COPY.assign} disabled={busy} onClick={() => void assign()} /> : null}
      </>:null}
      </div>
    </div>}>
    {capture?.takeovers?.map(source=><p key={source.sourceId} data-spec-id="offline.original-uebernommen">{OFFLINE_TAKEOVER_COPY.taken(source.actorName)}</p>)}
    <div data-spec-id="rein" className={`${styles.capture} ev-rein${mode ? " ev-rein--erg" : ""}`} onKeyDown={event => {
      if (showCamera && (event.key === " " || event.key === "Enter") && !(event.target as HTMLElement).closest("input,textarea,select,button,a,[contenteditable=true]")) { event.preventDefault(); kameraAusloeser.current?.click(); }
    }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); chooseFiles(event.dataTransfer.files); }}
      onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); chooseFiles(event.clipboardData.files); } }}>
      {proposalFailure && proposalFailure.key === proposalKey ? <div role="alert" className={styles.readResult}>
        <p>{proposalFailure.message}</p>
        <Button text={INTAKE_CAPTURE_VIEW_COPY.reloadProposal} onClick={()=>{setProposalFailure(null);setProposalAttempt(attempt=>attempt+1);}}/>
      </div> : null}
      {choice?.satz&&!choice.haupt&&!choice.frage?<p>{choice.satz}</p>:null}
      {showSituation&&capture&&recognizedKind==='ware'&&!capture.customerId&&ports.receiveOnsiteQuote&&ports.canCreateQuote&&ports.canCreateCustomer&&capture.packageContext?.status==='OK'&&capture.packageContext.candidates.length===0?<Button text={PACKAGE_ONSITE_COPY.open} onClick={()=>setOnsite(true)} disabled={busy}/>:null}
      {cameraPreview && !hidePreviousResult ? <div className={styles.cameraPreview}>
        <Image src={cameraPreview.url} width={80} height={60} unoptimized alt={INTAKE_CAPTURE_VIEW_COPY.photoPreview}/>
        <span role="status">{photoSaved ? INTAKE_CAPTURE_VIEW_COPY.photoSaved : error && photoPending && !busy
          ? INTAKE_CAPTURE_VIEW_COPY.photoRetry : INTAKE_CAPTURE_VIEW_COPY.saving}</span>
        {photoPending && !busy && error ? <Button text={CAPTURE_COPY.uploadRetry} onClick={() => void upload(pending)}/> : null}
      </div> : null}
      {showSituation&&capture?<IntakeSituation readOriginal={ports.readCaptureOriginal} capture={capture} kind={recognizedKind} busy={busy} quotes={quoteCandidates} onCustomerCandidate={id=>void choosePackageCustomer(id)} onQuote={id=>openObject("kvware",id+"#"+capture.id)} primary={resultMain} proposal={proposalAction} onAssign={()=>void assign()} onOriginal={file=>openObject("original",capture.id+"#"+file)} onOrder={order=>openObject("ware",order+"#"+capture.id)} onMore={()=>cameraAvailable?anotherPage():input.current?.click()} onEdit={()=>{setSituationRequested(false);setHidePreviousResult(true);}} onTask={()=>openIntakeTask(capture.id)}/>:null}
      <div className={`${styles.notePane} ev-rein-feld`} hidden={showSituation} style={showSituation?{display:"none"}:undefined}>
        {contextLoading ? <p role="status">Kontext wird gelesen …</p> : null}
        {createContext ? <div data-spec-id="rein.kontext" className="ev-rein-kontext">
          <strong>für {createContext.label}</strong>
          <Button data-spec-id="rein.kontext-entfernen" text={CAPTURE_COPY.removeContext} icon="x" onClick={() => setCreateContext(null)} />
        </div> : null}
        {contextError ? <div role="alert" className="kr-stapel"><Hinweis ton="warn">{contextError}</Hinweis>
          <Button text={CAPTURE_COPY.readContext} onClick={() => { setContextLoading(true); setContextAttempt(value => value + 1); }} />
        </div> : null}
        {blockedReceiver && !error ? <p role="status">Foto-Anfrage wird geöffnet …</p> : null}
        {closeRequested ? <p role="status">Aufnahmen werden gesichert · das Fenster schließt nach der Bestätigung.</p> : null}
        {cameraAvailable && !receiving && pendingRequests.map(request => <Button key={request.id} text={CAPTURE_COPY.acceptDevice} onClick={() => void acceptRequest(request.id)} disabled={deviceWorking} />)}
        {receiving && photoRequest ? <p role="status">{photoRequest.photoCount} an den PC gesendet</p> : null}
        <div className={styles.editor}>
          {showCamera ? <Positionskamera titel={INTAKE_CAPTURE_VIEW_COPY.title}
            schliessen={() => { setCameraRequested(false); setCameraPreview(preview => preview?.id === null ? null : preview); }} fotografiere={fotografiereEingang}
            einreihen={files => chooseFiles(files, true)} status={null}
            eingang={{
              dokument: mode !== "eingangsfoto",
              gesperrt: busy || deviceWorking || blockedReceiver,
              ausloeser: kameraAusloeser,
              eingaben: <>
                {notizfeld}
                <button type="button" data-spec-id="rein.diktat" aria-pressed={dictating}
                  disabled={!dictationAvailable || busy} onClick={toggleDictation}>
                  {dictating ? INTAKE_CAPTURE_VIEW_COPY.dictateStop : INTAKE_CAPTURE_VIEW_COPY.dictate}
                </button>
                <button type="button" data-spec-id="rein.datei" onClick={() => input.current?.click()} disabled={busy}>
                  {CAPTURE_COPY.file}
                </button>
              </>,
            }}/> : notizfeld}
          {!showCamera && !hasCapturedContent && !pending.length && !text.trim() ? <div className={styles.dropHint} aria-hidden="true">
            <span className={styles.frameEdge}><i/><i/><i/><i/><span className={styles.lens}/></span>
            <b className={styles.desktopHint}>{INTAKE_CAPTURE_VIEW_COPY.dropFile}</b>
            <b className={styles.mobileHint}>{INTAKE_CAPTURE_VIEW_COPY.clipHint}</b>
          </div> : null}
          {!mode ? <details className={styles.manual}>
            <summary>{INTAKE_CAPTURE_VIEW_COPY.manual}</summary>
            <div>
              <Button art="leise" icon="inbox" title="Taste A" text={CAPTURE_COPY.order} disabled={contextLoading || Boolean(contextError)} data-spec-id="rein.auftrag-erfassen" onClick={() => onOrder(createContext?.customerId)} />
              <Button art="leise" icon="user" title="Taste K" text={CAPTURE_COPY.customer} data-spec-id="rein.kunde-anlegen" onClick={() => onCustomer()} />
            </div>
          </details> : null}
          {!showCamera && <button type="button" className={styles.attach} data-spec-id="rein.datei" aria-label={INTAKE_CAPTURE_VIEW_COPY.chooseFile} title={INTAKE_CAPTURE_VIEW_COPY.chooseFile} onClick={() => input.current?.click()} disabled={busy || blockedReceiver}><Icon name="clip" /></button>}
        </div>
        {text.trim() && noteRead?.status === "reading" ? <p role="status">{INTAKE_CAPTURE_VIEW_COPY.reading}</p> : null}
        {text.trim() && noteRead?.status === "failed" ? <div role="alert" className={styles.readResult}>
          <p>{noteRead.message}</p>
          {noteRead.manual ? <Button text={INTAKE_CAPTURE_VIEW_COPY.assignManually} disabled={busy || !scope} onClick={()=>void assign()}/>
            : <Button text={INTAKE_CAPTURE_VIEW_COPY.readAgain} onClick={()=>{setNoteRead(null);setReadAttempt(attempt=>attempt+1);}}/>}
        </div> : null}
        {text.trim() && noteRead?.status === "ready" ? <section aria-label="Erkannt" aria-live="polite" className={styles.readResult}>
          <strong>{INTAKE_CAPTURE_VIEW_COPY.proposal}</strong>
          {noteRead.customers.map(customer => <span key={customer.id}>{customer.name} · Vorschlag aus dem Namen</span>)}
          {noteRead.data.recognition.fields.map((field,index)=><span key={index}>{field.value}</span>)}
          {noteRead.data.recognition.positions.map((position,index)=><span key={index}>{[position.quantity,position.unit,position.name,position.surfaceRequested].filter(Boolean).join(" ")}</span>)}
          {noteRead.data.concerns.filter(value => !dismissed.includes(value.id)).map(concern => <Button key={concern.id} text={`${concern.label} ×`} onClick={() => dismissConcern(concern.id)} />)}
          {!noteRead.customers.length && !noteRead.data.recognition.fields.length && !noteRead.data.recognition.positions.length && !noteRead.data.concerns.some(value=>!dismissed.includes(value.id)) ?
            <><p>{EINGANG_VORSCHLAG_COPY.vonWem}</p><Button text={INTAKE_CAPTURE_VIEW_COPY.assignManually} disabled={busy || !scope} onClick={()=>void assign()}/></> : null}
        </section> : null}
      </div>
      <div className={styles.attachments} hidden={showSituation}>
        {photoRequest && !receiving ? <div data-spec-id="rein.zustand.uebergabe" className="ev-rein-qr">
          <p>QR mit dem Handy scannen oder dort „Fotos für den PC“ antippen · 10 Minuten gültig</p>
          {qrImage ? <Image src={qrImage} width={216} height={216} unoptimized alt="QR-Code für Fotos mit Tablet/Handy" /> : null}
          {qrLink ? <a href={qrLink}>Fotos für den PC öffnen</a> : null}
          <p>{photoRequest.photoCount} Fotos am Eingang</p>
          {photoRequest.photoCount > 0 ? <Button data-spec-id="rein.fertig-lesen" text={CAPTURE_COPY.readDone} onClick={() => void finishPhotos("fertig")} disabled={deviceWorking} /> : null}
          <Button data-spec-id="rein.uebergabe-abbrechen" text={CAPTURE_COPY.cancel} onClick={() => void finishPhotos("abgebrochen")} disabled={deviceWorking} />
        </div> : null}
        <input ref={input} type="file" multiple hidden disabled={blockedReceiver||busy} onChange={event => { chooseFiles(event.target.files); event.target.value = ""; }} />
        {busy && progress.total > 0 ? <p role="status">{`${progress.done} von ${progress.total} hochgeladen · wird übertragen und geprüft …`}</p> : null}
        {capture&&hasCapturedContent&&!hidePreviousResult ? <div data-spec-id={capture.files.some(file => file.status === "fehler") ? "rein.zustand.fehler" : capture.files.some(file => ["wartet", "laeuft"].includes(file.status)) ? "rein.zustand.laden" : "rein.zustand.erkannt"}>
          <strong>{capture.files.some(file => file.status === "fehler") ? capture.files.every(file => file.secured === true) ? "Nicht lesbar · Original gesichert" : "Original noch nicht gesichert" : capture.files.some(file => ["wartet", "laeuft"].includes(file.status)) ? "Wird gelesen · Original gesichert" : mode === "eingangsfoto" ? "Eingangsfoto gesichert" : (capture.recognition?.source === "hand" ? "Gewählt · " : "Erkannt · ") + kindNames[recognizedKind]}</strong>
          {capture.recognition?.text ? <p className="ev-rein-original">{capture.recognition.text}</p> : null}
          {capture.files.map(file => <div key={file.id}><p>{file.name} · {file.secured === true ? "Original gesichert" : "Übertragung offen"}</p>
            {file.secured === true ? <Button data-spec-id={"rein.original." + file.id} art="leise" text={file.name + " anzeigen"} onClick={() => openObject("original", capture.id + "#" + file.id)} /> : null}
          </div>)}
          {!mode && (recognizedKind === "unklar" || recognizedKind === "ware") && Boolean(capture.expectedOrders?.length) ? <section data-spec-id="rein.erwartet" className="kr-stapel"><h3>Erwartete Ware</h3>
            {capture.expectedOrders!.map(order => <Button key={order.id} data-spec-id="rein.erwartet-waehlen" text={order.number + " · " + (order.customerName ?? "Kunde fehlt") + " · " + (order.title ?? "Titel fehlt")}
              onClick={() => openObject("ware", order.id + "#" + capture.id)} />)}
          </section> : null}
          {cameraAvailable && capture.files.length > 0 && !busy ? <div className="kr-stapel">
            <Button data-spec-id="rein.weitere-seite" icon="camera" text={CAPTURE_COPY.anotherPage} onClick={anotherPage} />
            {!receiving && !photoRequest ? <Button data-spec-id="rein.fertig-lesen" text={CAPTURE_COPY.readDone} onClick={() => void finishReading()} /> : null}
          </div> : null}
          {mode&&capture.files.length&&!busy?<div className="kr-stapel">
            <Button data-spec-id="rein.neues-foto" text={CAPTURE_COPY.newPhoto} onClick={()=>setHidePreviousResult(true)}/>
          </div>:null}
        </div> : null}
        {pending.length && !busy && !(cameraPreview && !hidePreviousResult && photoPending && error)
          ? <Button text={CAPTURE_COPY.uploadRetry} onClick={() => void upload(pending)} /> : null}
      </div>
      {liveError ? <Hinweis ton="warn">{liveError}</Hinweis> : null}
      {error ? <div role="alert"><Hinweis ton="warn">{error}</Hinweis></div> : null}
    </div>
  </Dialog>{onsite&&capture?<PackageOnsiteEditor capture={capture} ports={ports} onCapture={setCapture} onClose={()=>{setOnsite(false);if(getCapture)void getCapture(capture.id).then(result=>{if(result.code==='OK')setCapture(result.capture);});}} onPause={()=>onClose(PACKAGE_ONSITE_COPY.savedDraft)} onDone={message=>onClose(message)}/>:null}</div>;
}
