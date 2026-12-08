export type Id = string;
export type Decimal = string;
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface Actor { id: Id; name: string }
export interface Capabilities {
  book: boolean; count: boolean; closeInventory: boolean; configure: boolean;
  seePrices: boolean; seeTeamHistory: boolean; order: boolean;
}
export interface WorkContext {
  orderId: Id; extraWorkId?: Id | null; itemId?: Id | null;
  returnToken: string; returnLabel: string;
  imPreisEnthalten?: boolean;
}
export type Entry = { kind: 'material' } | { kind: 'inventory'; ortId?: Id | null } | { kind: 'document'; documentId: Id }
  | { kind: 'work'; context: WorkContext };
/** Presentation DTO, not a writable database document. All fields come from the host reader. */
export interface LagerSnapshot {
  revision: string; actor: Actor; capabilities: Capabilities;
  mode: 'connected' | 'test'; now: string; timeZone: 'Europe/Berlin';
  view: { [key: string]: Json };
  /** Owned by the application's durable outbox; restored when the module is reopened. */
  pendingCommands:Command[];
}
export interface Route { stock: Id; to: Id; kind?: 'consumption' }
export interface OperationArgs {
  quick: [Id, Decimal, Id, Id, Route, Id | null, boolean?];
  undoQuick: [Id]; undo: [Id];
  receipt: [Array<{product:Id;stock:Id;qty:Decimal}>,Id,Id?];
  startCount: [string]; count: [number,Decimal,'exact'|'estimate',number|null];
  reopenCount: [inventoryId:Id,stockId:Id,countStamp:string];
  refreshCount: []; closeCount: []; extendInventory: [string];
  setReason: [Id,Id,string]; settings: [Id,{[key:string]:Json}];
  route: [Id,Id,Id]; createMaterial: [{[key:string]:Json}];
  removeEntry: ['product'|'stock'|'place'|'floor'|'group',Id];
  addGroup: [string]; addLocation: [string,Id,Id|null]; addFloor:[string];
  ensureLabel: ['stock'|'group'|'place'|'floor',Id];
  print: [Array<{kind:string;target:Id}>,Id];
  confirmImport: [Id,{[key:string]:Json}]; receiveImport: [Id];
  resolveLine: [Id,Id,Id]; documentQuantity: [Id,Id,Decimal];
  config: [Id,{[key:string]:Json}]; purchase: [{[key:string]:Json}];
  draft: [Id,'order'|'quote',Id|null]; discardDraft: [Id];
  receiveOrder: [Id,Id,Decimal,boolean]; invoiceOrder: [Id,Id,Decimal,Decimal];
  setWorkContext: [WorkContext|null];
}
export type OperationKind = keyof OperationArgs;
export type LagerOperation = { [K in OperationKind]: {
  kind: K; args: OperationArgs[K]; operationId: Id;
  /** Stable references supplement any legacy presentation index. */
  subject?: { inventoryId?: Id; stockId?: Id; materialId?: Id };
}}[OperationKind];
export interface Command {
  commandId: Id; expectedRevision: string; operations: LagerOperation[];
  /** From the host clock. Server validates offline time; never trust browser identity. */
  occurredAt: string;
  /** Per opened host card, never a global active order shared by devices. */
  workContext?:WorkContext|null;
}
export type CommandResult =
  | {status:'saved';commandId:Id;snapshot:LagerSnapshot;eventId?:Id}
  | {status:'conflict';commandId:Id;snapshot:LagerSnapshot;message:string}
  | {status:'rejected';commandId:Id;message:string}
  | {status:'queued'|'unknown';commandId:Id;message:string};
export type ExternalRequest =
  | {kind:'qr.resolve';code:string}
  | {kind:'qr.scan'}
  | {kind:'material.capture'}
  | {kind:'labels.print';jobId:Id;requestId:Id}
  | {kind:'purchase.submit';draftId:Id;requestId:Id}
  | {kind:'work.return';context:WorkContext}
  | {kind:'work.retry';orderId:Id}
  | {kind:'document.open';documentId:Id}
  | {kind:'inventory.archive'}
  | {kind:'inventory.movements'; artikelId:Id; ortId:Id}
  | {kind:'inventory.compare';inventoryId:Id}
  | {kind:'inbox.open'|'orders.open'}
  | {kind:'inventory.export';inventoryId:Id;format:'pdf'|'csv'};
export type ExternalResult =
  | {status:'done'|'test';snapshot?:LagerSnapshot;value?:Json;message?:string}
  | {status:'unavailable'|'unknown'|'rejected';message:string};
/** Implement this once over the application's existing public ports. Never write a submitted view. */
export interface LagerPort {
  load(entry?:Entry): Promise<LagerSnapshot>;
  execute(command:Command): Promise<CommandResult>;
  getCommand(commandId:Id): Promise<CommandResult>;
  external(request:ExternalRequest,signal?:AbortSignal): Promise<ExternalResult>;
  subscribe?(listener:()=>void):()=>void;
}
export interface Runtime { now():string; newId():string }
export interface LagerHandle {
  open(entry:Entry):Promise<void>; refresh():Promise<void>; idle():Promise<void>; destroy():void;
}
