export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_MAX_QUERY_LENGTH = 80;
export const SEARCH_MAX_HITS = 20;
export const SEARCH_MAX_HITS_PER_TYPE = 10;

export type SearchHitType = "ORDER" | "CUSTOMER" | (string & {});

export type SearchMatchField =
  | "orderNumber"
  | "orderRecord"
  | "title"
  | "customerName"
  | "task"
  | "part"
  | "partNote"
  | "material"
  | "surface"
  | "dueDate"
  | "name"
  | "companyName"
  | "customerNumber"
  | "city"
  | "customerRecord"
  | "phone"
  | "contactPerson"
  | "email"
  | "quoteNumber"
  | "invoiceNumber"
  | "note"
  | "position";

export type SearchSource = "Auftragsbestand" | "Kundenstamm" | (string & {});

export type SearchHit = {
  matchKind?:'phonetic'|'spelling';
  type: SearchHitType;
  id: string;
  title: string;
  subtitle: string;
  status: string;
  matchField: SearchMatchField;
  source: SearchSource;
  matchLabel: string;
  matchValue: string;
  context: string;
  href: `/${string}`;
  actionLabel: string;
};

export type SearchOrderPart = {
  name: string;
  internalNotes?: string | null;
  material: string | null;
  surfaceRequested: string | null;
};

export type SearchOrderDocument = {
  id: string;
  orderNumber: string;
  customerName: string | null;
  title: string;
  task: string | null;
  station: string;
  status: string;
  dueDate: string;
  parts: readonly SearchOrderPart[];
};

export type SearchCustomerDocument = {
  id: string;
  customerNumber: string | null;
  name: string;
  companyName: string | null;
  customerType: string;
  city: string | null;
  phone?: string | null;
  contactPerson?: string | null;
  email?: string | null;
};

export type SearchCustomerBatch = {
  records: readonly SearchCustomerDocument[];
  /** False only when the adapter can prove that the source returned its complete match set. */
  exhaustive: boolean;
};

export type SearchCoverage = {
  returnedHits: number;
  matchingHitsAtLeast: number;
  truncated: boolean;
};

export type SearchPorts = {
  readOrders: () => Promise<readonly SearchOrderDocument[]>;
  searchCustomers: (query: string) => Promise<SearchCustomerBatch>;
  readTimestamp: () => string;
  providers?: readonly SearchProvider[];
};

export type SearchProviderBatch = {
  hits: readonly SearchHit[];
  /** False when the provider can prove that its complete match set was returned. */
  exhaustive: boolean;
};

/** A module-owned search provider. The search UI only consumes this stable contract. */
export type SearchProvider = {
  id: string;
  label: SearchSource;
  search: (query: string) => Promise<SearchProviderBatch>;
};

export type SearchTenantResult =
  | {
      code: "OK";
      query: string;
      hits: SearchHit[];
      checkedSources: SearchSource[];
      /** Authorized sources which could not be read; never reported as searched. */
      failedSources?: SearchSource[];
      checkedAt: string | null;
      coverage: SearchCoverage;
    }
  | { code: "UNAUTHENTICATED"; message: string }
  | { code: "FORBIDDEN"; message: string }
  | { code: "CONFLICT"; message: string }
  | { code: "VALIDATION_ERROR"; message: string }
  | { code: "UNAVAILABLE"; message: string };

export type SearchDialogState =
  | "idle"
  | "loading"
  | "empty"
  | "data"
  | "denial"
  | "error"
  | "conflict";

export type SearchDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: (query: string, showDevice: (result: SearchTenantResult) => void) => Promise<SearchTenantResult>;
  onSelect: (hit: SearchHit) => void;
  commands?: {
    onNewIntake?: () => void;
    onGoodsOut?: () => void;
    onFinish?: () => void;
    onExtraWork?: () => void;
    onWeek?: () => void;
  };
  debounceMs?: number;
};
