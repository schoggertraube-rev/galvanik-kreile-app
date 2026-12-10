import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { GlobalCreatePorts } from "../GlobalCreateFlow";
import { IntakeCaptureDialog } from "../ui/IntakeCaptureDialog";
import type { IntakeCapture } from "../captureContract";
import {readPendingOriginals,acknowledgePendingOriginal} from '../pendingOriginals';

vi.mock("../pendingOriginals", () => ({
  readPendingOriginals: vi.fn(async () => []),
  retainPendingOriginal: vi.fn(async () => undefined),
  acknowledgePendingOriginal: vi.fn(async () => undefined),
}));

afterEach(() => { cleanup();vi.mocked(readPendingOriginals).mockResolvedValue([]);vi.clearAllMocks();vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("B2 Notizerkennung", () => {
  beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })); });
  const data = { recognition: { fields: [], positions: [] }, concerns: [] };
  const basePorts = {
    getCaptureScope: async () => ({ code: "OK", scope: "TEST-B2" }),
    searchIntakeCustomers: async () => ({ code: "OK", customers: [] }),
  };

  it("zeigt den gelesenen Vorschlag auch bei ausstehender Kundensuche", async () => {
    const searchIntakeCustomers = vi.fn(() => new Promise(() => {}));
    const readCaptureNote = vi.fn().mockResolvedValue({ code: "OK", data: {
      ...data, recognition: { fields: [{ field: "city", value: "TEST-Ort", source: "Notiz" }], positions: [] },
    } });
    render(<IntakeCaptureDialog ports={{ ...basePorts, searchIntakeCustomers, readCaptureNote } as unknown as GlobalCreatePorts}
      onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
    fireEvent.change(screen.getByRole("textbox", {name: "Dein Anliegen"}), {target: {value: "TEST Musterfirma"}});
    expect(await screen.findByText("TEST-Ort")).toBeVisible();
    expect(searchIntakeCustomers).toHaveBeenCalled();
    expect(screen.queryByText("Wird gelesen …")).toBeNull();
  });

  it("beendet eine ausstehende Lesung und ignoriert ihre verspätete Antwort nach dem Wiederholen", async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const reader = vi.fn().mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ code: "FORBIDDEN", message: "Veraltete Antwort" });
      })).mockResolvedValue({ code: "OK", data });
      const dialog = () => <IntakeCaptureDialog ports={{ ...basePorts, readCaptureNote: reader,
        searchIntakeCustomers: async () => ({ code: "OK", customers: [] }) } as unknown as GlobalCreatePorts}
        onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>;
      const {rerender} = render(dialog());
      const note = screen.getByRole("textbox", { name: "Dein Anliegen" });
      fireEvent.change(note, { target: { value: "TEST unbekannt" } });
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(screen.getByText("Wird gelesen …")).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(12_000));
      const error = screen.getByText(/Der Lesedienst antwortet nicht/).closest('[role="alert"]') as HTMLElement;
      expect(within(error).getAllByRole("button")).toHaveLength(1);
      expect(note).toHaveValue("TEST unbekannt");
      rerender(dialog());
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(reader).toHaveBeenCalledTimes(1);
      expect(error).toBeVisible();
      fireEvent.click(within(error).getByRole("button", { name: "Erneut lesen" }));
      await act(() => vi.advanceTimersByTimeAsync(400));
      await act(async () => finish());
      expect(screen.getByText("Von wem ist das?")).toBeVisible();
      expect(screen.queryByText("Veraltete Antwort")).toBeNull();
      expect(screen.queryByText("Wird gelesen …")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("öffnet bei fehlendem Lesedienst die manuelle Zuordnung der gespeicherten Notiz", async () => {
    const id = crypto.randomUUID();
    const capture = { id, version: 1, text: "TEST Notiz", files: [], concerns: [] };
    const openCaptureObject = vi.fn().mockReturnValue(true);
    const saveCaptureNote = vi.fn().mockResolvedValue({ code: "OK", capture });
    render(<IntakeCaptureDialog ports={{ ...basePorts, openCaptureObject, saveCaptureNote } as unknown as GlobalCreatePorts}
      onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
    fireEvent.change(screen.getByRole("textbox", { name: "Dein Anliegen" }), { target: { value: capture.text } });
    const message = await screen.findByText(/Der Lesedienst ist nicht eingerichtet/);
    const alert = within(message.closest('[role="alert"]') as HTMLElement);
    expect(alert.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(alert.getByRole("button", { name: "Manuell zuordnen" }));
    await waitFor(() => expect(openCaptureObject).toHaveBeenCalledWith("mailein", id + "#rein"));
    expect(saveCaptureNote.mock.calls[0][0].text).toBe(capture.text);
  });
});

it('resumes the selected offline original and binds its actual capture command to the original login scope',async()=>{
 vi.stubGlobal('matchMedia',vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
 const id=crypto.randomUUID(),scope='a'.repeat(64),textstand=crypto.randomUUID(),deviceCapturedAt='2026-11-13T10:00:00.000Z',takeover={sourceId:'quarantine:TEST-held',deviceId:crypto.randomUUID(),sha256:'b'.repeat(64),originalRecord:'TEST synthetic source descriptor'};
 vi.mocked(readPendingOriginals).mockResolvedValue([{kind:'note',id,itemId:id,text:'TEST held original',textstand,dismissed:[],expectedVersion:0,deviceCapturedAt,takeover}]);
 const capture:IntakeCapture={id,version:1,text:'TEST held original',customerId:null,orderId:null,assignment:'offen',usage:'info',concerns:[],files:[],takeovers:[{...takeover,actorId:crypto.randomUUID(),actorName:'TEST original actor',deviceCapturedAt,sourceCommandId:textstand}]};
 const save=vi.fn(async()=>({code:'OK',capture})),getScope=vi.fn();
 const ports={offlineScope:scope,getCaptureScope:getScope,saveCaptureNote:save} as unknown as GlobalCreatePorts;
 render(<IntakeCaptureDialog resumePendingId={id} ports={ports} onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
 await screen.findByDisplayValue('TEST held original');expect(getScope).not.toHaveBeenCalled();
 fireEvent.click(await screen.findByRole('button',{name:'Später zuordnen'}));
 await waitFor(()=>expect(save).toHaveBeenCalledWith(expect.objectContaining({itemId:id,textstand,text:'TEST held original',takeover,deviceCapturedAt,expectedVersion:0}),scope));
 await waitFor(()=>expect(acknowledgePendingOriginal).toHaveBeenCalledWith(scope,id,textstand,capture.takeovers));
});

it("resumes the general note without taking a queued workshop photo from its own upload",async()=>{
 vi.stubGlobal("matchMedia",vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
 vi.spyOn(navigator,"onLine","get").mockReturnValue(false);
 const scope="a".repeat(64),photoId=crypto.randomUUID(),noteId=crypto.randomUUID();
 vi.mocked(readPendingOriginals).mockResolvedValue([
  {kind:"file",id:photoId,itemId:crypto.randomUUID(),file:new File(["TEST"],"TEST-Werkstatt.png",{type:"image/png"}),
   kontext:{auftragId:crypto.randomUUID(),teilId:crypto.randomUUID(),fotoArt:"teile",phase:"arbeit"}},
  {kind:"note",id:noteId,itemId:noteId,text:"TEST allgemeine Notiz",textstand:crypto.randomUUID(),dismissed:[]},
 ]);
 const ports={offlineScope:scope,getCaptureScope:vi.fn()} as unknown as GlobalCreatePorts;
 render(<IntakeCaptureDialog ports={ports} onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
 expect(await screen.findByDisplayValue("TEST allgemeine Notiz")).toBeVisible();
 expect(screen.queryByText("TEST-Werkstatt.png")).not.toBeInTheDocument();
 expect(acknowledgePendingOriginal).not.toHaveBeenCalled();
});

it('PE204 loads package expectation once per version outside the file polling interval',async()=>{
 vi.stubGlobal('matchMedia',vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
 const capture:IntakeCapture={id:crypto.randomUUID(),version:1,text:'TEST Paket',customerId:null,orderId:null,assignment:'offen',usage:'offen',concerns:[],recognition:{kind:'ware',text:'TEST Paket'},files:[{id:crypto.randomUUID(),name:'TEST-paket.png',mime:'image/png',bytes:1,readable:false,secured:true,status:'fertig'}]};
 const packageContext={status:'OK' as const,customers:[],candidates:[],ambiguous:false,moreCandidates:false};
 const getCapture=vi.fn<NonNullable<GlobalCreatePorts['getCapture']>>(async(_id,_context,options)=>({code:'OK',capture:{...capture,...(options?.packageExpectation?{packageContext}:{})}}));
 let timerId=0;const timers=new Map<number,()=>void>();
 vi.stubGlobal('setInterval',vi.fn((callback:()=>void)=>{timers.set(++timerId,callback);return timerId;}));vi.stubGlobal('clearInterval',vi.fn((id:number)=>timers.delete(id)));
 const fetchPort=vi.fn(async()=>Response.json([]));vi.stubGlobal('fetch',fetchPort);
 const ports={getCapture,getCaptureScope:vi.fn(async()=>({code:'OK',scope:'TEST-pe-poll'})),prepareCaptureFile:vi.fn(async()=>({code:'OK',upload:null})),finishCaptureFile:vi.fn(async()=>({code:'OK',capture}))} as unknown as GlobalCreatePorts;
 const {container}=render(<IntakeCaptureDialog ports={ports} onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
 await waitFor(()=>expect(ports.getCaptureScope).toHaveBeenCalled());
 const file=new File(['TEST'],capture.files[0].name,{type:'image/png'});Object.defineProperty(file,'arrayBuffer',{value:async()=>new Uint8Array([1]).buffer});
 fireEvent.change(container.querySelector('input[type="file"]')!,{target:{files:[file]}});
 await waitFor(()=>expect(getCapture.mock.calls.filter(call=>call[2]?.packageExpectation===true)).toHaveLength(1));
 await screen.findByRole('heading',{name:'Absender nicht erkannt'});
 fetchPort.mockResolvedValueOnce(Response.json([{id:crypto.randomUUID(),itemId:capture.id,fileId:capture.files[0].id,at:new Date().toISOString()}]));
 for(const callback of timers.values())callback();
 await waitFor(()=>expect(getCapture.mock.calls.some(call=>call[2]?.packageExpectation===false)).toBe(true));
 window.dispatchEvent(new CustomEvent('kreile:intake-changed'));
 await waitFor(()=>expect(getCapture.mock.calls.filter(call=>call[2]?.packageExpectation===false).length).toBeGreaterThan(1));
 expect(getCapture.mock.calls.filter(call=>call[2]?.packageExpectation===true)).toHaveLength(1);
});

it("zeigt das Eingangs-Kamerabild vor der Quittung und wiederholt mit derselben Dateikennung", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const stop = vi.fn();
  const mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) };
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: mediaDevices });
  onTestFinished(() => {
    if (descriptor) Object.defineProperty(navigator, "mediaDevices", descriptor);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  let encodeOriginal: BlobCallback = () => {};
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementation(callback => { encodeOriginal = callback; });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,VEVTVA==");
  const NativeFile = File;
  vi.stubGlobal("File", class extends NativeFile {
    async arrayBuffer() { return new Uint8Array([1]).buffer; }
  });
  let rejectFirst: (result: { code: string; message: string }) => void = () => {};
  const prepare = vi.fn().mockImplementationOnce(() => new Promise(resolve => { rejectFirst = resolve; }))
    .mockResolvedValueOnce({ code: "OK", upload: null });
  const finish = vi.fn(async (fileId: string) => ({
    code: "OK", capture: {
      id: prepare.mock.calls[0][0].itemId, version: 1, customerId: null, orderId: null,
      assignment: "offen", usage: "offen", concerns: [],
      files: [{ id: fileId, name: "TEST-kamera.jpg", mime: "image/jpeg", bytes: 1, secured: true, status: "wartet" }],
    },
  }));
  const ports = {
    getCaptureScope: async () => ({ code: "OK", scope: "TEST-KAM-02" }),
    prepareCaptureFile: prepare, finishCaptureFile: finish,
  } as unknown as GlobalCreatePorts;
  render(<IntakeCaptureDialog ports={ports} onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button", { name: "Foto aufnehmen" }));
  const shutter = screen.getByRole("button", { name: "Foto aufnehmen" });
  const video = screen.getByLabelText("Kamera");
  Object.defineProperties(video, { readyState: { value: 2 }, videoWidth: { value: 1920 }, videoHeight: { value: 1080 } });
  await waitFor(() => expect(shutter).toBeEnabled());
  fireEvent.click(shutter);

  expect(await screen.findByRole("img", { name: "Letzte Aufnahme" })).toBeVisible();
  expect(prepare).not.toHaveBeenCalled();
  expect(encode).toHaveBeenCalledExactlyOnceWith(expect.any(Function), "image/jpeg", 0.92);
  await act(async () => encodeOriginal(new Blob(["TEST"], { type: "image/jpeg" })));
  expect(screen.getByRole("textbox", { name: "Dein Anliegen" })).toBeEnabled();
  expect(screen.queryByText("Foto gespeichert")).not.toBeInTheDocument();
  await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  await act(async () => rejectFirst({ code: "VALIDATION_ERROR", message: "TEST Übertragung abgelehnt" }));
  expect(screen.getByRole("alert")).toHaveTextContent("TEST Übertragung abgelehnt");
  fireEvent.click(screen.getByRole("button", { name: "Erneut übertragen" }));

  expect(await screen.findByText("Foto gespeichert")).toBeVisible();
  expect(prepare.mock.calls[1]).toEqual(prepare.mock.calls[0]);
  expect(finish).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
  cleanup();
});

describe("S23a: follow-up on a saved original",()=>{
  it("uses the suggested command and rereads the same original without a manual kind choice",async()=>{
    vi.stubGlobal("matchMedia",vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json([])));
    const capture:IntakeCapture={id:crypto.randomUUID(),version:1,text:null,customerId:null,orderId:null,
      assignment:"offen",usage:"offen",concerns:[],recognition:{kind:"unklar",text:""},
      files:[{id:crypto.randomUUID(),name:"SYNTHETISCH-s23.png",mime:"image/png",bytes:1,readable:false,secured:true,status:"fertig"}]};
    const option={vorschlagId:"a".repeat(64),knopf:"Ja, zuordnen",satz:"Soll ich den Eingang TEST Kunde zuordnen?",grund:"TEST Originalhinweis",kunde:"TEST Kunde"};
    const vorschlag={satz:option.satz,haupt:option,oder:[],frage:null,anliegenRest:[]};
    const taskOption={...option,vorschlagId:"b".repeat(64),knopf:"Aufgabe anlegen",satz:"Weiter mit Aufgabe anlegen"};
    const taskProposal={...vorschlag,satz:taskOption.satz,haupt:taskOption,anliegenRest:["aufgabe"]};
    const readCaptureProposal=vi.fn(async()=>({code:"OK",vorschlag:taskProposal})).mockResolvedValueOnce({code:"OK",vorschlag});
    const runCaptureProposal=vi.fn(async(input:{vorschlagId:string})=>input.vorschlagId===taskOption.vorschlagId
      ?{code:"OK",vorschlag:taskProposal,oeffne:"aufgabe"}
      :{code:"OK",vorschlag:{...vorschlag,satz:null,haupt:null}});
    const getCapture=vi.fn(async()=>({code:"OK",capture:{...capture,version:2,customerId:"TEST-kunde",assignment:"bestaetigt"}}));
    const ports={getCaptureScope:vi.fn(async()=>({code:"OK",scope:"synthetic-s23a-only"})),getCapture,
      prepareCaptureFile:vi.fn(async()=>({code:"OK",upload:null})),finishCaptureFile:vi.fn(async()=>({code:"OK",capture})),
      readCaptureProposal,runCaptureProposal} as unknown as GlobalCreatePorts;
    const {container}=render(<IntakeCaptureDialog ports={ports} onClose={vi.fn()} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
    await waitFor(()=>expect(ports.getCaptureScope).toHaveBeenCalled());
    const file=new File(["x"],capture.files[0].name,{type:"image/png"});
    Object.defineProperty(file,"arrayBuffer",{value:async()=>new Uint8Array([1]).buffer});
    fireEvent.change(container.querySelector('input[type="file"]')!,{target:{files:[file]}});
    await waitFor(()=>expect(readCaptureProposal).toHaveBeenCalledWith(capture.id));
    const follow=await screen.findByRole("button",{name:option.knopf});
    expect(screen.getByRole("button",{name:"Original ansehen · "+capture.files[0].name})).toBeEnabled();
    fireEvent.click(screen.getByRole("button",{name:"Anders zuordnen"}));
    expect(screen.queryByRole("button",{name:"Eingangsrechnung"})).toBeNull();
    fireEvent.click(follow);
    await waitFor(()=>expect(runCaptureProposal).toHaveBeenCalledWith({itemId:capture.id,vorschlagId:option.vorschlagId,clientEventId:expect.any(String)}));
    expect(getCapture).toHaveBeenCalledWith(capture.id,undefined,{packageExpectation:false});
    const opened=vi.fn();
    const consume=(event:Event)=>{
      opened((event as CustomEvent).detail);
      event.preventDefault();
    };
    window.addEventListener("kreile:oeffne",consume);
    try{
      fireEvent.click(await screen.findByRole("button",{name:taskOption.knopf}));
      await waitFor(()=>expect(opened).toHaveBeenCalledExactlyOnceWith({ziel:"aufgabe",
        taskRequest:{reference:{type:"eingang",id:capture.id},kind:"aufgabe",itemId:capture.id}}));
    }finally{
      window.removeEventListener("kreile:oeffne",consume);
    }
  });
});

it.each([0, 1])("zeigt beim Schließen der Geräteanfrage mit %i bestätigten Fotos den passenden Status", async (photoCount) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const id = crypto.randomUUID();
  const request = { id, itemId: crypto.randomUUID(), status: "angefordert", photoCount: 0 };
  const deviceRequest = vi.fn(async (input: { command: string }) => ({
    code: "OK",
    requests: input.command === "request" ? [request] : input.command === "end" ? [{ ...request, photoCount }] : [],
  }));
  const saveCaptureNote = vi.fn();
  const onClose = vi.fn();
  const ports = { deviceRequest, saveCaptureNote } as unknown as GlobalCreatePorts;
  render(<IntakeCaptureDialog ports={ports} onClose={onClose} onOrder={vi.fn()} onCustomer={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button", { name: "Foto aufnehmen" }));
  await screen.findByText("0 Fotos am Eingang");
  fireEvent.click(screen.getByRole("button", { name: "Eingang schließen" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledExactlyOnceWith(photoCount ? "Gespeichert · Büro ordnet zu" : undefined));
  expect(deviceRequest.mock.calls.filter(([command]) => command.command === "end")).toHaveLength(1);
  expect(saveCaptureNote).not.toHaveBeenCalled();
});
