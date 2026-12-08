"use client";

import { FileText, Image as ImageIcon, Loader2, Paperclip } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getDomainAttachmentOriginalAction, getDomainAttachmentsAction } from "@/app/actions/domainAttachments.actions";
import { getIntakeCaptureAction, openIntakeOriginalAction } from "@/app/actions/eingang.actions";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import { retainPendingOriginal } from "@/lib/offline/pendingStore";
import { syncOriginals } from "@/lib/offline/syncOriginals";
import { getIntakeDeviceId, type IntakeFileContext } from "@/modules/eingang/public";
import { INTAKE_FILE_CONTEXT_COPY } from "@/ui/eingangCopy";
import { ORDER_CARD_PHOTO_COPY } from "@/ui/ordersCopy";
import { Fotobetrachter } from "@/ui/kr/design-final/Fotobetrachter";
import styles from "./DomainAttachmentPanel.module.css";

const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const MAX_BYTES = 20 * 1024 * 1024;

type Attachment = { attachmentId: string; mimeType: string | null; fileBytes: number | null; recordedAt: string; intakeOriginal?:true; intakeItemId?:string; intakeName?:string; intakePart?:number; intakeTotal?:number; intakeSecured?:boolean };
const bildId = (datei: Attachment) => `${datei.intakeItemId ?? "scan"}:${datei.attachmentId}`;
const istBild = (datei: Attachment) => ["image/jpeg", "image/png", "image/webp"].includes(datei.mimeType ?? "");
type FotoFreigabe = { id: string; scope: string; url?: string; bis?: number; fehler?: string };
function sizeLabel(bytes: number | null) {
  if (bytes === null) return "Größe nicht verfügbar";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function uploadDomainAttachment(targetType:'CUSTOMER'|'ORDER',targetId:string,file:File,scope:string|null) {
  if(!ACCEPTED.has(file.type)||file.size<1||file.size>MAX_BYTES)throw Error('Erlaubt sind PDF, JPG, PNG und WebP bis 20 MB.');
  return uploadContextOriginal(targetType==='ORDER'?{auftragId:targetId}:{kundeId:targetId},file,scope);
}

/** Reads the receipt for this file in its original context. Merely viewing it never starts recognition. */
export async function leseOriginalBestaetigung(itemId: string, fileId: string, kontext: {orderId?: string; customerId?: string}) {
  const result = await getIntakeCaptureAction(itemId, kontext);
  if (result.code !== "OK") return null;
  const datei = result.capture.files.find(file => file.id === fileId && file.secured === true);
  return datei ? {code: "OK" as const, id: datei.id, erkennungsbeleg: datei.erkennungsbeleg} : null;
}

/** The cards and the workshop use the same original queue and read-back. */
export async function uploadContextOriginal(kontext:IntakeFileContext,file:File,scope:string|null,versuch?:{itemId:string;id:string}) {
  if(!scope)return {code:'FORBIDDEN' as const,message:INTAKE_FILE_CONTEXT_COPY.contextForbidden};
  const {itemId,id}=versuch??{itemId:crypto.randomUUID(),id:crypto.randomUUID()};
  await retainPendingOriginal(scope,{id,itemId,kind:'file',file,deviceId:getIntakeDeviceId(),kontext,
    ...(kontext.teilId && kontext.fotoArt==='teile'?{captureOrigin:'warenfoto' as const}:{})});
  const pending={code:'PENDING' as const,message:INTAKE_FILE_CONTEXT_COPY.pending};
  if(!navigator.onLine)return {...pending,queuedForReconnect:true as const};
  try{
    await syncOriginals(scope,()=>scope,{followUp:true});
    return await leseOriginalBestaetigung(itemId, id, kontext.auftragId ? {orderId:kontext.auftragId} : {customerId:kontext.kundeId}) ?? pending;
  }catch{return pending;}
}

type PanelProps = { targetType: "CUSTOMER" | "ORDER"; targetId: string; serverBusy?: boolean };

export function DomainAttachmentPanel(props: PanelProps) {
  const { offlineScope, role, hasPermission, hasArea } = usePermissions();
  const mayUpload = offlineScope !== null && hasPermission('perm_op_photos') && hasArea(props.targetType === 'ORDER' ? 'auftraege' : 'kunden');
  const scope = JSON.stringify([props.targetType, props.targetId, offlineScope, role, mayUpload]);
  // Auch während eines Akten- oder Benutzerwechsels darf kein Bild der vorigen Akte sichtbar bleiben.
  return <DomainAttachmentContents key={scope} {...props} offlineScope={offlineScope} mayUpload={mayUpload} />;
}

function DomainAttachmentContents({ targetType, targetId, serverBusy = false, offlineScope, mayUpload }:
  PanelProps & { offlineScope: string | null; mayUpload: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Attachment[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "uploading" | "error">("loading");
  const [message, setMessage] = useState("");
  const [foto, setFoto] = useState<FotoFreigabe | null>(null);
  const lesevorgang = useRef(0);
  const scope = JSON.stringify([targetType, targetId, offlineScope, serverBusy]);
  const fotos = items.filter(item => istBild(item) && (!item.intakeOriginal || item.intakeSecured));
  const aktuellesFoto = !serverBusy && foto?.scope === scope ? foto : null;
  const bildposition = fotos.findIndex(item => bildId(item) === aktuellesFoto?.id);
  useEffect(() => () => { lesevorgang.current++; }, [scope]);
  useEffect(() => {
    if (!foto?.bis) return;
    const timer = window.setTimeout(() => setFoto(aktuell => aktuell === foto
      ? {scope: foto.scope, id: foto.id, fehler: "Private Downloadfreigabe ist abgelaufen."} : aktuell), Math.max(0, foto.bis - Date.now()));
    return () => window.clearTimeout(timer);
  }, [foto]);

  const load = useCallback(async () => {
    try {
      const result = await getDomainAttachmentsAction({ targetType, targetId });
      if (result.code !== "OK") {
        setState("error"); setMessage(result.message); return;
      }
      setItems(result.data);
      setState("ready");
      setMessage("");
    } catch {
      setState("error");
      setMessage("Fotos und Dokumente sind derzeit nicht verfügbar.");
    }
  }, [targetId, targetType]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const choose = async (file: File | undefined) => {
    if (!file||!mayUpload||serverBusy) return;
    if (!ACCEPTED.has(file.type) || file.size < 1 || file.size > MAX_BYTES) {
      setState("error"); setMessage("Erlaubt sind PDF, JPG, PNG und WebP bis 20 MB."); return;
    }
    setState("uploading"); setMessage("Datei wird sicher gespeichert …");
    try {
      const result=await uploadDomainAttachment(targetType,targetId,file,offlineScope);
      if(result.code==='OK')await load();
      else {setState(result.code==='PENDING'?'ready':'error');setMessage(result.message);}
    } catch (error) {
      setState("error"); setMessage(error instanceof Error ? error.message : "Datei konnte nicht sicher gespeichert werden.");
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  const leseOriginal = async (item: Attachment) => {
    const result = item.intakeOriginal
      ? await openIntakeOriginalAction({fileId:item.attachmentId,clientEventId:crypto.randomUUID(),
        ...(targetType==='ORDER'?{orderId:targetId}:{customerId:targetId})})
      : await getDomainAttachmentOriginalAction({ attachmentId:item.attachmentId });
    if (result.code !== "OK") throw new Error(result.message);
    const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const downloadUrl='original' in result?result.original.downloadUrl:result.data.downloadUrl;
    if(!downloadUrl)throw new Error("Original ist nicht zum Öffnen freigegeben.");
    const url = new URL(downloadUrl);
    if (!baseUrl || url.origin !== new URL(baseUrl).origin || url.username || url.password || url.hash
      || !url.pathname.startsWith("/storage/v1/object/sign/scans/") || url.searchParams.getAll("token").length !== 1 || !url.searchParams.get("token"))
      throw new Error("Der sichere Download-Link ist ungültig.");
    return url.toString();
  };
  const open = async (item: Attachment) => {
    try { window.open(await leseOriginal(item), "_blank", "noopener,noreferrer"); }
    catch (error) { setState("error"); setMessage(error instanceof Error ? error.message : "Original ist derzeit nicht verfügbar."); }
  };
  // Das Wischen wechselt ausschließlich zwischen echten Bildern dieser Akte. Jeder Abruf verwendet dieselbe Originalprüfung.
  const waehleFoto = async (position: number) => {
    const item = fotos[position];
    if (!item || serverBusy) return;
    const vorgang = ++lesevorgang.current;
    const auswahl = {id: bildId(item), scope};
    const bis = Date.now() + 60_000;
    setFoto(auswahl);
    try {
      const url = await leseOriginal(item);
      if (bis <= Date.now()) throw new Error("Private Downloadfreigabe ist abgelaufen.");
      if (vorgang === lesevorgang.current) setFoto({...auswahl, url, bis});
    } catch (error) {
      if (vorgang === lesevorgang.current) setFoto({...auswahl, fehler: error instanceof Error ? error.message : "Foto ist derzeit nicht verfügbar."});
    }
  };

  return <section className={styles.panel} aria-label="Fotos und Dokumente" data-domain-uploading={state==='uploading'?'true':undefined}>
    {aktuellesFoto && bildposition >= 0 && <Fotobetrachter titel={fotos[bildposition].intakeName ?? "Foto"}
      src={aktuellesFoto.url} original={aktuellesFoto.url} position={bildposition} anzahl={fotos.length}
      laedt={!aktuellesFoto.url && !aktuellesFoto.fehler} meldung={aktuellesFoto.fehler} waehlen={waehleFoto}
      schliessen={() => { lesevorgang.current++; setFoto(null); }}
      bildfehler={() => setFoto(aktuell => aktuell === aktuellesFoto ? {id: aktuell.id, scope, fehler: "Foto konnte nicht geladen werden."} : aktuell)} />}
    <header><div><p>Privater Ablageort</p><h3>Fotos & Dokumente</h3></div><button type="button" onClick={() => input.current?.click()} disabled={state === "uploading"||!mayUpload||serverBusy} aria-busy={serverBusy||undefined}><Paperclip />Hinzufügen</button></header>
    <input ref={input} className={styles.file} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => void choose(event.target.files?.[0])} />
    {state === "loading" || state === "uploading" ? <p className={styles.status} role="status"><Loader2 />{message || "Dokumente werden geladen …"}</p> : null}
    {state === "error" || (message && state === "ready") ? <p className={styles.error} role="alert">{message}</p> : null}
    {state === "ready" && items.length === 0 ? <p className={styles.empty}>Noch keine Fotos oder Dokumente hinterlegt.</p> : null}
    {items.length ? <ol>{items.map((item) => <li key={`${item.intakeItemId??'scan'}:${item.attachmentId}`} className={styles.documentItem}>
      <span className={styles.icon}>{item.mimeType === "application/pdf" ? <FileText /> : <ImageIcon />}</span>
      <span><strong>{item.intakeName??(item.mimeType === "application/pdf" ? "PDF-Dokument" : "Foto")}</strong><small>{item.intakeOriginal?`Aus Eingang · Beleg ${item.intakePart}/${item.intakeTotal} · `:''}{sizeLabel(item.fileBytes)} · {new Date(item.recordedAt).toLocaleString("de-DE")}</small>{item.intakeOriginal&&!item.intakeSecured?<small>Original ist noch nicht sicher gespeichert.</small>:null}</span>
      <div className={styles.documentActions}><button type="button" disabled={serverBusy || (item.intakeOriginal&&!item.intakeSecured)}
        onClick={() => istBild(item) ? void waehleFoto(fotos.findIndex(f => bildId(f) === bildId(item))) : void open(item)}>
        {istBild(item) ? ORDER_CARD_PHOTO_COPY.ansehen : "Öffnen"}</button></div>
    </li>)}</ol> : null}
  </section>;
}
