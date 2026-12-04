export type IntakeSearchRecord = {
  fileId: string;
  fileName: string;
  subject: string | null;
  sender: string | null;
  customerName: string | null;
  orderNumber: string | null;
  status: string;
  match: "file" | "subject" | "sender" | "customer" | "order" | "content";
};
