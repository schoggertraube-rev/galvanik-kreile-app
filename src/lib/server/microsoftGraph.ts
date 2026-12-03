import "server-only";
import {pageReadFetchPort,DEFAULT_PAGE_READ_SETTINGS,outsidePageReadBudget} from '@/db/readBudget';
import type {PageReadSettings} from '@/modules/fundament/public';
import {createHash} from "node:crypto";

const GRAPH_ROOT = "https://graph.microsoft.com/v1.0";
const TOKEN_SCOPE = "https://graph.microsoft.com/.default";
const REQUIRED_ENV = [
  "MS_GRAPH_TENANT_ID",
  "MS_GRAPH_CLIENT_ID",
  "MS_GRAPH_CLIENT_SECRET",
  "MS_GRAPH_MAILBOX",
] as const;

type FetchPort = typeof fetch;
/** Root composition supplies the existing canonical tenant reader, never SQL here.
 * PL22.11.02:51: legacy/missing values retain the one canonical startup default. */
export type GraphReadSettingsSource=()=>Promise<PageReadSettings|null|undefined>;
/** Retain caller cancellation and the request-wide read deadline even in
 * legacy Sent-Items adapters with their own provider timeout. */
function boundedGraphRead(fetchPort:FetchPort,readSettings?:GraphReadSettingsSource):FetchPort{
 let settings:ReturnType<GraphReadSettingsSource>|undefined;
 return pageReadFetchPort(async(input,init)=>{
  const source=await(settings??=readSettings?readSettings():Promise.resolve(undefined));
  const queryTimeoutMs=source?.queryTimeoutMs??DEFAULT_PAGE_READ_SETTINGS.graphTimeoutMs;
  const original=init?.signal??(input instanceof Request?input.signal:undefined);
  const providerDeadline=AbortSignal.timeout(queryTimeoutMs);
  return fetchPort(input,{...init,signal:original?AbortSignal.any([original,providerDeadline]):providerDeadline});
 });
}

type Environment = Record<string, string | undefined>;

export type GraphConfigurationStatus =
  | { code: "READY" }
  | { code: "IN_KLAERUNG"; missing: string[] };

type GraphConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailbox: string;
};

export type GraphInboxMessage = {
  id: string;
  internetMessageId: string | null;
  subject: string;
  senderName: string;
  senderAddress: string;
  receivedAt: string;
  preview: string;
  body: string;
  hasAttachments: boolean | null;
};

export type GraphMailAttachment = {
  filename: string;
  contentType: "application/pdf";
  bytes: Uint8Array;
};
export type GraphInboxAttachment = {
  id: string;
  filename: string;
  contentType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  bytes: Uint8Array;
};

type GraphResult<T> =
  | { code: "OK"; data: T }
  | { code: "IN_KLAERUNG"; message: string }
  | { code: "UNAVAILABLE"; message: string };

class GraphProviderError extends Error {
  constructor(readonly safeCode: string) {
    super(safeCode);
  }
}

function logMicrosoftGraphFailure(code: string, error: unknown) {
  console.error(`[${code}]`, error instanceof Error ? error.message : "UNKNOWN_ERROR");
}

function safeProviderCode(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "UNKNOWN";
  const error = (payload as Record<string, unknown>).error;
  const code = typeof error === "string"
    ? error
    : error && typeof error === "object" && !Array.isArray(error)
      ? (error as Record<string, unknown>).code
      : null;
  return typeof code === "string" && /^[A-Za-z0-9_.-]{1,120}$/.test(code) ? code : "UNKNOWN";
}

async function providerFailure(response: Response, operation: string): Promise<never> {
  const payload = await response.clone().json().catch((error) => {
    logMicrosoftGraphFailure("MICROSOFT_GRAPH_ERROR_PAYLOAD_INVALID", error);
    return null;
  });
  throw new GraphProviderError(`${operation}_${response.status}_${safeProviderCode(payload)}`);
}

function unavailable(message: string, error: unknown): GraphResult<never> {
  logMicrosoftGraphFailure("MICROSOFT_GRAPH_UNAVAILABLE", error);
  return {
    code: "UNAVAILABLE",
    message: error instanceof GraphProviderError ? `${message} Fehlercode: ${error.safeCode}.` : message,
  };
}

function value(env: Environment, name: (typeof REQUIRED_ENV)[number]) {
  const result = env[name]?.trim();
  return result ? result : null;
}

export function readMicrosoftGraphConfigurationStatus(
  env: Environment = process.env,
): GraphConfigurationStatus {
  const missing = REQUIRED_ENV.filter((name) => !value(env, name));
  return missing.length ? { code: "IN_KLAERUNG", missing: [...missing] } : { code: "READY" };
}

function readConfig(env: Environment): GraphConfig | null {
  if (readMicrosoftGraphConfigurationStatus(env).code !== "READY") return null;
  return {
    tenantId: value(env, "MS_GRAPH_TENANT_ID")!,
    clientId: value(env, "MS_GRAPH_CLIENT_ID")!,
    clientSecret: value(env, "MS_GRAPH_CLIENT_SECRET")!,
    mailbox: value(env, "MS_GRAPH_MAILBOX")!,
  };
}

async function accessToken(config: GraphConfig, fetchPort: FetchPort): Promise<string> {
  const response = await pageReadFetchPort(fetchPort)(
    `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "client_credentials",
        scope: TOKEN_SCOPE,
      }),
      cache: "no-store",
    },
  );
  if (!response.ok) await providerFailure(response, "GRAPH_TOKEN");
  const payload = (await response.json()) as { access_token?: unknown };
  if (typeof payload.access_token !== "string" || payload.access_token.length < 20) {
    throw new Error("GRAPH_TOKEN_INVALID");
  }
  return payload.access_token;
}

function clean(value: unknown, max?: number): string {
  return typeof value === "string" ? value.replace(/\0/g, "").trim().slice(0, max) : "";
}

function parseMessage(value: unknown, bodyLimit?: number): GraphInboxMessage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const sender = row.from && typeof row.from === "object" && !Array.isArray(row.from)
    ? (row.from as Record<string, unknown>).emailAddress
    : null;
  const address = sender && typeof sender === "object" && !Array.isArray(sender)
    ? sender as Record<string, unknown>
    : {};
  const body = row.body && typeof row.body === "object" && !Array.isArray(row.body)
    ? row.body as Record<string, unknown>
    : {};
  const id = clean(row.id, 1024);
  const senderAddress = clean(address.address, 320).toLowerCase();
  const receivedAt = clean(row.receivedDateTime, 64);
  if (!id || !senderAddress || !/^\S+@\S+\.\S+$/.test(senderAddress) || !Number.isFinite(Date.parse(receivedAt))) return null;
  return {
    id,
    internetMessageId: clean(row.internetMessageId, 1024) || null,
    subject: clean(row.subject, 500) || "Ohne Betreff",
    senderName: clean(address.name, 300) || senderAddress,
    senderAddress,
    receivedAt: new Date(receivedAt).toISOString(),
    preview: clean(row.bodyPreview, 1000),
    body: clean(body.content, bodyLimit),
    hasAttachments: row.hasAttachments === true,
  };
}

async function graphGetMessage(
  config: GraphConfig,
  token: string,
  path: string,
  fetchPort: FetchPort,
): Promise<Response> {
  return pageReadFetchPort(fetchPort)(`${GRAPH_ROOT}/users/${encodeURIComponent(config.mailbox)}/${path}`, {
    headers: {
      authorization: `Bearer ${token}`,
      prefer: 'outlook.body-content-type="text"',
    },
    cache: "no-store",
  });
}

/** Current server-configured identity; contains no credential and is never accepted from a client. */
export function readMicrosoftGraphMailbox(env:Environment=process.env):string|null{return readConfig(env)?.mailbox.toLowerCase()??null;}

export type GraphInboxContinuation={watermark:string|null;cursorUrl:string|null;remaining:number|null;maxMessages?:number};
type GraphInboxProgress={startRemaining:number|null;startUrl:string;cursorUrl:string|null;remaining:number|null;incomplete:Array<{id:string}>};
export async function listMicrosoftGraphInbox(
  env: Environment = process.env,
  fetchPort: FetchPort = fetch,
  continuation?:GraphInboxContinuation,
): Promise<GraphResult<GraphInboxMessage[]> & Partial<GraphInboxProgress>> {
  const config = readConfig(env);
  if (!config) return { code: "IN_KLAERUNG", message: "Microsoft 365 ist noch nicht für die Preview verbunden." };
  try {
    const query=new URLSearchParams({
      "$top":"50", "$count":"true", "$orderby":"receivedDateTime asc",
      "$select":"id,internetMessageId,subject,from,receivedDateTime,bodyPreview,body,hasAttachments",
    });
    if(continuation?.watermark!==null&&continuation?.watermark!==undefined){
      const time=Date.parse(continuation.watermark);
      if(!Number.isFinite(time))throw Error('GRAPH_WATERMARK_INVALID');
      query.set('$filter','receivedDateTime ge '+new Date(time-5*60000).toISOString());
    }
    const base=new URL(`${GRAPH_ROOT}/users/${encodeURIComponent(config.mailbox)}/`);
    const inbox=new URL('mailFolders/inbox/messages?'+query,base);
    const checked=(value:string)=>{
      const url=new URL(value);
      if(url.origin!==inbox.origin||url.pathname.toLowerCase()!==inbox.pathname.toLowerCase()||url.username||url.password||url.hash)throw Error('GRAPH_INBOX_CURSOR_INVALID');
      return url;
    };
    const start=checked(continuation?.cursorUrl??inbox.href);
    const maximum=continuation?.maxMessages??500;
    if(!Number.isSafeInteger(maximum)||maximum<0||maximum>500)throw Error('GRAPH_INBOX_BUDGET_INVALID');
    if(maximum<50)return {code:'OK',data:[],...(continuation?{startRemaining:continuation.remaining,startUrl:start.href,cursorUrl:start.href,remaining:continuation.remaining,incomplete:[]}:{})};
    const token=await accessToken(config,fetchPort);
    const data:GraphInboxMessage[]=[],incomplete:Array<{id:string}>=[],seen=new Set<string>();
    let next:URL|null=start,walked=0,total:number|null=continuation?.cursorUrl?continuation.remaining:null;
    let startRemaining=total;
    while(next!==null&&walked+50<=maximum&&seen.size<500){
      if(seen.has(next.href))throw Error('GRAPH_INBOX_CURSOR_CYCLE');
      seen.add(next.href);
      const response=await graphGetMessage(config,token,next.pathname.slice(base.pathname.length)+next.search,fetchPort);
      if(!response.ok)await providerFailure(response,'GRAPH_INBOX');
      const payload=await response.json() as {value?:unknown;'@odata.nextLink'?:unknown;'@odata.count'?:unknown};
      if(!Array.isArray(payload.value)||payload.value.length>50)throw Error('GRAPH_INBOX_INVALID');
      if(total===null&&continuation?.cursorUrl==null&&typeof payload['@odata.count']==='number'&&Number.isSafeInteger(payload['@odata.count'])&&payload['@odata.count']>=0){total=payload['@odata.count'];startRemaining=total;}
      walked+=payload.value.length;
      for(const raw of payload.value){
        const parsed=parseMessage(raw, 20_000);
        if(parsed)data.push(parsed);
        else {if(!raw||typeof raw!=='object'||typeof raw.id!=='string'||!raw.id||raw.id.length>1024)throw Error('GRAPH_INBOX_MESSAGE_ID_REQUIRED');incomplete.push({id:raw.id});}
      }
      const link=payload['@odata.nextLink'];
      if(link===null||link===undefined)next=null;
      else {if(typeof link!=='string'||!link)throw Error('GRAPH_INBOX_CURSOR_INVALID');next=checked(link);}
    }
    const progress:GraphInboxProgress={startRemaining,startUrl:start.href,cursorUrl:next?.href??null,incomplete,remaining:next===null?0:total===null||total<=walked?null:total-walked};
    return {code:'OK',data,...(continuation?progress:{})};
  } catch(error) {
    return unavailable("Der Outlook-Posteingang ist momentan nicht sicher erreichbar.",error);
  }
}

export async function readMicrosoftGraphMessage(
  messageId: string,
  env: Environment = process.env,
  fetchPort: FetchPort = fetch,
): Promise<GraphResult<GraphInboxMessage>> {
  const config = readConfig(env);
  if (!config) return { code: "IN_KLAERUNG", message: "Microsoft 365 ist noch nicht für die Preview verbunden." };
  if (!messageId || messageId.length > 1024) return { code: "UNAVAILABLE", message: "Die Mailkennung ist ungültig." };
  try {
    const token = await accessToken(config, fetchPort);
    const query = new URLSearchParams({ "$select": "id,internetMessageId,subject,from,receivedDateTime,bodyPreview,body,hasAttachments" });
    const response = await graphGetMessage(config, token, `messages/${encodeURIComponent(messageId)}?${query}`, fetchPort);
    if (!response.ok) await providerFailure(response, "GRAPH_MESSAGE");
    const message = parseMessage(await response.json());
    if (!message || message.id !== messageId) throw new Error("GRAPH_MESSAGE_INVALID");
    return { code: "OK", data: message };
  } catch (error) {
    return unavailable("Die Outlook-Mail ist momentan nicht sicher erreichbar.", error);
  }
}

export async function sendMicrosoftGraphMail(
  input: { to: string; subject: string; body: string; attachment?: GraphMailAttachment; additionalAttachments?:GraphMailAttachment[]; replyToMessageId?: string;clientRequestId?:string },
  env: Environment = process.env,
  fetchPort: FetchPort = fetch,
): Promise<GraphResult<{ accepted: true }>> {
  return outsidePageReadBudget<GraphResult<{accepted:true}>>(async()=>{
  const config = readConfig(env);
  if (!config) return { code: "IN_KLAERUNG", message: "Microsoft 365 ist noch nicht für die Preview verbunden." };
  try {
      if(input.clientRequestId!==undefined&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.clientRequestId))throw Error('GRAPH_REQUEST_ID_INVALID');
    const token = await accessToken(config, fetchPort);
      const attachments = input.attachment ? [input.attachment,...input.additionalAttachments??[]].map(attachment=>({
      "@odata.type": "#microsoft.graph.fileAttachment",
        name: attachment.filename,
        contentType: attachment.contentType,
        contentBytes: Buffer.from(attachment.bytes).toString("base64"),
      })) : undefined;
    const endpoint = input.replyToMessageId
      ? `${GRAPH_ROOT}/users/${encodeURIComponent(config.mailbox)}/messages/${encodeURIComponent(input.replyToMessageId)}/reply`
      : `${GRAPH_ROOT}/users/${encodeURIComponent(config.mailbox)}/sendMail`;
    const response = await pageReadFetchPort(fetchPort)(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          subject: input.subject,
          body: { contentType: "Text", content: input.body },
          toRecipients: [{ emailAddress: { address: input.to } }],
          ...(attachments ? { attachments } : {}),
            ...(!input.replyToMessageId&&input.clientRequestId?{internetMessageHeaders:[{name:'x-kreile-request-id',value:input.clientRequestId}]}:{}),
        },
        ...(!input.replyToMessageId ? { saveToSentItems: true } : {}),
      }),
      cache: "no-store",
    });
    if (response.status !== 202) await providerFailure(response, "GRAPH_SEND");
    return { code: "OK", data: { accepted: true } };
  } catch (error) {
    return unavailable("Die E-Mail konnte nicht sicher an Microsoft 365 übergeben werden.", error);
  }
  });
}

/** Resolve an uncertain send by its immutable provider header, never by subject. */
export async function readMicrosoftGraphSentMailByRequest(input:{clientRequestId:string;recipient:string;preparedAt:string},env:Environment=process.env,fetchPort:FetchPort=fetch,readSettings?:GraphReadSettingsSource):Promise<GraphResult<{graphMessageId:string;internetMessageId:string;clientRequestId:string|null;sentAt:string}|{notFound:true}>>{
 const config=readConfig(env);if(!config)return {code:'IN_KLAERUNG',message:'Microsoft 365 ist noch nicht verbunden.'};
 if(!/^[0-9a-f-]{36}$/i.test(input.clientRequestId)||!Number.isFinite(Date.parse(input.preparedAt)))return {code:'UNAVAILABLE',message:'Versandbeleg fehlt.'};
 const bounded=boundedGraphRead(fetchPort,readSettings);
 try{
  const token=await accessToken(config,bounded),select='id,internetMessageId,internetMessageHeaders';
  const query=new URLSearchParams({'$top':'100','$select':select,'$filter':'sentDateTime ge '+new Date(Date.parse(input.preparedAt)-60000).toISOString()});
  let endpoint=`${GRAPH_ROOT}/users/${encodeURIComponent(config.mailbox)}/mailFolders/sentitems/messages?${query}`;
  const matches:string[]=[],seen=new Set<string>();
  for(let page=0;page<10;page++){
   if(seen.has(endpoint))throw Error('GRAPH_SENT_SCAN_CYCLE');seen.add(endpoint);
   const response=await bounded(endpoint,{headers:{authorization:`Bearer ${token}`},cache:'no-store'});if(!response.ok)await providerFailure(response,'GRAPH_SENT_INTENT_SCAN');
   const payload=await response.json() as {value?:unknown;'@odata.nextLink'?:unknown};if(!Array.isArray(payload.value))throw Error('GRAPH_SENT_SCAN_INVALID');
   for(const value of payload.value){
    let row=value as Record<string,unknown>;if(!row||typeof row.id!=='string'||!row.id)throw Error('GRAPH_SENT_SCAN_ITEM_INVALID');
    if(!Array.isArray(row.internetMessageHeaders)){
     const detail=await graphGetMessage(config,token,'messages/'+encodeURIComponent(row.id)+'?'+new URLSearchParams({'$select':select}),bounded);
     if(!detail.ok)await providerFailure(detail,'GRAPH_SENT_INTENT_DETAIL');row=await detail.json() as Record<string,unknown>;
    }
    if(!Array.isArray(row.internetMessageHeaders))throw Error('GRAPH_SENT_SCAN_HEADERS_MISSING');
    const matched=row.internetMessageHeaders.filter((header:unknown)=>header&&typeof header==='object'&&'name'in header&&typeof header.name==='string'&&header.name.toLowerCase()==='x-kreile-request-id'&&'value'in header&&header.value===input.clientRequestId);
    if(matched.length){if(matched.length!==1||typeof row.internetMessageId!=='string')throw Error('GRAPH_SENT_SCAN_REFERENCE_INVALID');matches.push(row.internetMessageId);}
   }
   if(!payload['@odata.nextLink']){
    if(matches.length>1)throw Error('GRAPH_SENT_SCAN_AMBIGUOUS');
    if(!matches.length)return {code:'OK',data:{notFound:true}};
    const proof=await readMicrosoftGraphSentMailReference(matches[0],input.recipient,env,bounded,readSettings);
    if(proof.code!=='OK')return proof;
    if(proof.data.clientRequestId!==input.clientRequestId)throw Error('GRAPH_SENT_SCAN_REQUEST_MISMATCH');
    return proof;
   }
   if(typeof payload['@odata.nextLink']!=='string')throw Error('GRAPH_SENT_SCAN_NEXT_INVALID');
   const next=new URL(payload['@odata.nextLink']);
   if(next.origin!=='https://graph.microsoft.com'||decodeURIComponent(next.pathname).toLowerCase()!==(`/v1.0/users/${config.mailbox}/mailFolders/sentitems/messages`).toLowerCase())throw Error('GRAPH_SENT_SCAN_NEXT_FOREIGN');
   endpoint=next.href;
  }
  throw Error('GRAPH_SENT_SCAN_INCOMPLETE');
 }catch(error){return unavailable('Der Postausgang konnte nicht vollständig abgeglichen werden.',error);}
}

/** Read-only provider proof: a reply reference is tied to our immutable request header, never its subject. */
export async function readMicrosoftGraphSentMailReference(internetMessageId:string,replySender:string,env:Environment=process.env,fetchPort:FetchPort=fetch,readSettings?:GraphReadSettingsSource):Promise<GraphResult<{graphMessageId:string;internetMessageId:string;clientRequestId:string|null;sentAt:string}>>{
 const config=readConfig(env);if(!config)return {code:'IN_KLAERUNG',message:'Microsoft 365 ist noch nicht verbunden.'};
 if(!/^<[^<>\s]{1,998}>$/.test(internetMessageId)||!/^\S+@\S+\.\S+$/.test(replySender))return {code:'UNAVAILABLE',message:'Antwortreferenz fehlt oder ist ungültig.'};
 const bounded=boundedGraphRead(fetchPort,readSettings);
 try{
  const token=await accessToken(config,bounded),query=new URLSearchParams({'$top':'2','$filter':"internetMessageId eq '"+internetMessageId.replaceAll("'","''")+"'",'$select':'id,internetMessageId,from,toRecipients,isDraft,sentDateTime,internetMessageHeaders'});
  const response=await graphGetMessage(config,token,'mailFolders/sentitems/messages?'+query,bounded);if(!response.ok)await providerFailure(response,'GRAPH_SENT_REPLY_REFERENCE');
  const payload=await response.json() as {value?:unknown;'@odata.nextLink'?:unknown};
  if(!Array.isArray(payload.value)||payload.value.length!==1||payload['@odata.nextLink'])throw Error('GRAPH_SENT_REPLY_REFERENCE_NOT_UNIQUE');
  const row=payload.value[0] as Record<string,unknown>,from=row.from as {emailAddress?:{address?:unknown}}|undefined;
  const recipients=Array.isArray(row.toRecipients)?row.toRecipients as Array<{emailAddress?:{address?:unknown}}>:[];
  if(typeof row.id!=='string'||!row.id||row.id.length>1024||row.internetMessageId!==internetMessageId||row.isDraft!==false||typeof row.sentDateTime!=='string'||!Number.isFinite(Date.parse(row.sentDateTime))||typeof from?.emailAddress?.address!=='string'||from.emailAddress.address.toLowerCase()!==config.mailbox.toLowerCase()||!recipients.some(value=>typeof value.emailAddress?.address==='string'&&value.emailAddress.address.toLowerCase()===replySender.toLowerCase()))throw Error('GRAPH_SENT_REPLY_IDENTITY_INVALID');
  if(!Array.isArray(row.internetMessageHeaders))throw Error('GRAPH_SENT_REPLY_HEADERS_MISSING');
  const headers=row.internetMessageHeaders.filter((value:unknown)=>value&&typeof value==='object'&&'name'in value&&typeof value.name==='string'&&value.name.toLowerCase()==='x-kreile-request-id') as Array<{value?:unknown}>;
  if(headers.length>1||headers.length===1&&(typeof headers[0].value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(headers[0].value)))throw Error('GRAPH_SENT_REQUEST_HEADER_INVALID');
  return {code:'OK',data:{graphMessageId:row.id,internetMessageId,clientRequestId:headers.length?headers[0].value as string:null,sentAt:new Date(row.sentDateTime).toISOString()}};
 }catch(error){return unavailable('Die beantwortete Ausgangsmail konnte nicht sicher zugeordnet werden.',error);}
}

export async function readMicrosoftGraphAttachments(
  messageId: string,
  env: Environment = process.env,
  fetchPort: FetchPort = fetch,
): Promise<GraphResult<{ attachments: GraphInboxAttachment[]; skipped: number }>> {
  const config = readConfig(env);
  if (!config) return { code: "IN_KLAERUNG", message: "Microsoft 365 ist noch nicht für die Preview verbunden." };
  if (!messageId || messageId.length > 1024) return { code: "UNAVAILABLE", message: "Die Mailkennung ist ungültig." };
  try {
    const token = await accessToken(config, fetchPort);
    const response = await graphGetMessage(config, token, `messages/${encodeURIComponent(messageId)}/attachments`, fetchPort);
    if (!response.ok) await providerFailure(response, "GRAPH_ATTACHMENTS");
    const payload = await response.json() as { value?: unknown };
    if (!Array.isArray(payload.value)) throw new Error("GRAPH_ATTACHMENTS_INVALID");
    const attachments: GraphInboxAttachment[] = [];
    let skipped = 0;
    let total = 0;
    for (const entry of payload.value.slice(0, 20)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) { skipped += 1; continue; }
      const row = entry as Record<string, unknown>;
      const contentType = clean(row.contentType, 100);
      const encoded = typeof row.contentBytes === "string" ? row.contentBytes : "";
      const allowed = contentType === "application/pdf" || contentType === "image/jpeg" || contentType === "image/png" || contentType === "image/webp";
      if (!allowed || !encoded || typeof row.id !== "string") { skipped += 1; continue; }
      const bytes = new Uint8Array(Buffer.from(encoded, "base64"));
      const size = typeof row.size === "number" ? row.size : bytes.byteLength;
      const namedSignature = /(?:^|[_. -])(?:logo|signature|signatur)(?:[_. -]|$)/iu.test(typeof row.name === "string" ? row.name : "");
      const signatureImage = contentType.startsWith("image/") && ((bytes.byteLength < 10 * 1024 && (row.isInline === true || namedSignature)) || (row.isInline === true && typeof row.contentId === "string" && row.contentId.length > 0 && namedSignature));
      if (signatureImage) { skipped += 1; continue; }
      total += bytes.byteLength;
      if (bytes.byteLength < 1 || bytes.byteLength > 20 * 1024 * 1024 || total > 40 * 1024 * 1024 || size !== bytes.byteLength) { skipped += 1; continue; }
      attachments.push({ id: row.id, filename: clean(row.name, 120) || `Mailanhang-${attachments.length + 1}`, contentType, bytes });
    }
    skipped += Math.max(0, payload.value.length - 20);
    return { code: "OK", data: { attachments, skipped } };
  } catch (error) {
    return unavailable("Die Mailanhänge sind momentan nicht sicher erreichbar.", error);
  }
}

/** Preserve the provider's MIME bytes; never synthesize an email original from its preview. */
export async function readMicrosoftGraphMime(messageId:string,env:Environment=process.env,fetchPort:FetchPort=fetch):Promise<GraphResult<Uint8Array>> {
  const config=readConfig(env);
  if(!config)return {code:"IN_KLAERUNG",message:"Microsoft 365 ist noch nicht für die Preview verbunden."};
  if(!messageId||messageId.length>1024)return {code:"UNAVAILABLE",message:"Die Mailkennung ist ungültig."};
  try {
    const token=await accessToken(config,fetchPort);
    const response=await graphGetMessage(config,token,`messages/${encodeURIComponent(messageId)}/$value`,fetchPort);
    if(!response.ok)await providerFailure(response,"GRAPH_MIME");
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.byteLength<1||bytes.byteLength>20*1024*1024)throw new Error("GRAPH_MIME_SIZE_INVALID");
    return {code:"OK",data:bytes};
  }catch(error){return unavailable("Das Mail-Original konnte nicht sicher geladen werden.",error);}
}

/** Resolve a real reply target from Sent Items; no draft/send API or wider mail grant. */
export async function readMicrosoftGraphSentDocumentEvidence(
 internetMessageId:string,replySender:string,env:Environment=process.env,fetchPort:FetchPort=fetch,readSettings?:GraphReadSettingsSource,
):Promise<GraphResult<{graphMessageId:string;internetMessageId:string;sentAt:string;pdfSha256:string[]}>>{
 const config=readConfig(env);
 if(!config)return {code:'IN_KLAERUNG',message:'Microsoft 365 ist noch nicht für die Preview verbunden.'};
 if(!/^<[^<>\s]{1,998}>$/.test(internetMessageId)||!/^\S+@\S+\.\S+$/.test(replySender)||replySender.length>320)return {code:'UNAVAILABLE',message:'Die direkte Antwortreferenz ist nicht eindeutig lesbar.'};
 const boundedFetch=boundedGraphRead(fetchPort,readSettings);
 try{
  const token=await accessToken(config,boundedFetch),query=new URLSearchParams({'$top':'2','$filter':"internetMessageId eq '"+internetMessageId.replaceAll("'","''")+"'",'$select':'id,internetMessageId,from,toRecipients,isDraft,sentDateTime,hasAttachments'});
  const response=await graphGetMessage(config,token,'mailFolders/sentitems/messages?'+query,boundedFetch);
  if(!response.ok)await providerFailure(response,'GRAPH_REPLY_SENT_TARGET');
  const payload=await response.json() as {value?:unknown;'@odata.nextLink'?:unknown};
  if(!Array.isArray(payload.value)||payload.value.length!==1||payload['@odata.nextLink'])throw Error('GRAPH_REPLY_TARGET_NOT_UNIQUE');
  const row=payload.value[0] as Record<string,unknown>;
  const from=row.from as {emailAddress?:{address?:unknown}}|undefined;
  const recipients=Array.isArray(row.toRecipients)?row.toRecipients as Array<{emailAddress?:{address?:unknown}}>:[];
  if(typeof row.id!=='string'||!row.id||row.id.length>1024||row.internetMessageId!==internetMessageId||row.isDraft!==false||typeof row.sentDateTime!=='string'||!Number.isFinite(Date.parse(row.sentDateTime))||typeof from?.emailAddress?.address!=='string'||from.emailAddress.address.trim().toLowerCase()!==config.mailbox.toLowerCase()||!recipients.some(recipient=>typeof recipient.emailAddress?.address==='string'&&recipient.emailAddress.address.trim().toLowerCase()===replySender.toLowerCase()))throw Error('GRAPH_REPLY_TARGET_IDENTITY_INVALID');
  const attachments=await readMicrosoftGraphAttachments(row.id,env,boundedFetch);
  if(attachments.code!=='OK')return attachments;
  const hashes=[...new Set(attachments.data.attachments.filter(file=>file.contentType==='application/pdf').map(file=>createHash('sha256').update(file.bytes).digest('hex')))];
  if(!hashes.length)throw Error('GRAPH_REPLY_TARGET_PDF_MISSING');
  return {code:'OK',data:{graphMessageId:row.id,internetMessageId,sentAt:new Date(row.sentDateTime).toISOString(),pdfSha256:hashes}};
 }catch(error){return unavailable('Die beantwortete KV-Mail ist nicht eindeutig mit einem gesendeten Original-PDF belegt.',error);}
}

export type OutlookBusyPeriod={start:string;end:string;title?:string};
type CalendarTime={dateTime?:unknown;timeZone?:unknown};
function utcCalendarTime(value:CalendarTime|undefined){
 if(value?.timeZone!=='UTC'||typeof value.dateTime!=='string'||
   !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?$/.test(value.dateTime))throw Error('GRAPH_CALENDAR_TIME');
 const instant=new Date(value.dateTime+'Z');
 return instant.toISOString();
}
export async function readOutlookBusyPeriods(source:{calendarId:string;showTitles:boolean},range:{start:string;end:string},
 env:Environment=process.env,fetchPort:FetchPort=fetch,settings?:GraphReadSettingsSource):Promise<GraphResult<OutlookBusyPeriod[]>>{
 const config=readConfig(env);
 if(!config)return {code:'IN_KLAERUNG',message:'Outlook ist nicht eingerichtet.'};
 try{
  const bounded=boundedGraphRead(fetchPort,settings);
  const token=await accessToken(config,bounded);
  const path=`calendars/${encodeURIComponent(source.calendarId)}/calendarView`;
  const endpoint=new URL(`${GRAPH_ROOT}/users/${encodeURIComponent(config.mailbox)}/${path}`);
  endpoint.search=new URLSearchParams({startDateTime:range.start,endDateTime:range.end,'$top':'100',
   '$select':'start,end,showAs,isCancelled'+(source.showTitles?',sensitivity,subject':'')}).toString();
  const periods:OutlookBusyPeriod[]=[];
  let next:URL|null=endpoint;
  const visited=new Set<string>();
  while(next){
   if(next.origin!==endpoint.origin||next.pathname!==endpoint.pathname||visited.has(next.href)||visited.size>=100)throw Error('GRAPH_CALENDAR_CONTINUATION');
   visited.add(next.href);
   const response=await graphGetMessage(config,token,path+next.search,bounded);
   if(!response.ok)await providerFailure(response,'GRAPH_CALENDAR');
   const page=await response.json();
   if(!Array.isArray(page.value))throw Error('GRAPH_CALENDAR_ROWS');
   for(const row of page.value){
    if(row.isCancelled===true||row.showAs==='free')continue;
    if(row.isCancelled!==false||!['busy','tentative','oof','workingElsewhere'].includes(row.showAs))throw Error('GRAPH_CALENDAR_STATE');
    const start=utcCalendarTime(row.start),end=utcCalendarTime(row.end);
    if(end<=start)throw Error('GRAPH_CALENDAR_INTERVAL');
    if(start>=range.end||end<=range.start)continue;
    const title=source.showTitles&&row.sensitivity==='normal'?clean(row.subject,240):'';
    periods.push({start,end,...(title?{title}:{})});
   }
   next=page['@odata.nextLink']==null?null:new URL(page['@odata.nextLink']);
  }
  return {code:'OK',data:periods.sort((a,b)=>a.start.localeCompare(b.start))};
 }catch(error){return unavailable('Outlook-Belegung konnte nicht gelesen werden.',error);}
}
