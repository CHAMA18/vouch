export type Role = 'borrower' | 'lender';
export type DocumentKind = 'payslip' | 'contract' | 'deal' | 'bank_statement' | 'other';
export type RequestStatus = 'open' | 'funded' | 'withdrawn' | 'expired';
export type OfferStatus = 'active' | 'accepted' | 'declined' | 'withdrawn' | 'expired';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  institutionId: number | null;
  phone?: string;
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
}

export interface Institution {
  id: number;
  name: string;
  slug: string;
  type: string;
  tagline: string;
  about: string;
  accent: string;
  initials: string;
  verified?: boolean;
  suspended?: boolean;
  currencyCode?: string;
}

export interface Profile {
  location: string;
  occupation: string;
  employer: string;
  employmentType: string;
  monthlyIncomeCents: number;
  monthlyDebtsCents: number;
  creditBand: string;
  onboarded: boolean;
  dtiBps: number;
  monthlyHeadroomCents: number;
}

export interface MeResponse {
  user: User;
  profile?: Profile | null;
  institution?: Institution | null;
  emailVerificationRequired?: boolean;
  devVerificationToken?: string;
  verificationUrl?: string;
}

export interface AiDocumentScan {
  ok: boolean;
  engine: 'ai' | 'heuristic' | string;
  configured?: boolean;
  model?: string;
  kind?: DocumentKind | '';
  title?: string;
  period?: string;
  issuer?: string;
  summary?: string;
  confidence?: number;
  fields?: Record<string, string>;
  error?: string;
}

export interface DocumentMeta {
  id: number;
  kind: DocumentKind;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  scanStatus?: string;
  scannedAt?: string | null;
  retentionUntil?: string | null;
  deletionRequestedAt?: string | null;
  deletedAt?: string | null;
  aiScan?: AiDocumentScan | null;
}

export interface FirstLook {
  state: 'unclaimed' | 'active' | 'expired';
  active: boolean;
  claimedByYou: boolean;
  claimedByName: string | null;
  lenderId: number | null;
  claimedAt: string | null;
  expiresAt: string | null;
}

export interface RequestBase {
  id: number;
  ref: string;
  title: string;
  purposeCategory: string;
  note: string;
  amountCents: number;
  termMonths: number;
  currencyCode?: string;
  status: RequestStatus;
  firstLook: FirstLook;
  publishedAt: string;
  expiresAt: string;
  acceptedOfferId: number | null;
  acceptedAt: string | null;
  closingStatus?: 'not_started' | 'in_progress' | 'completed';
  closingCompletedAt?: string | null;
  createdAt: string;
}

export interface Offer {
  id: number;
  requestId: number;
  lender: Institution;
  amountCents: number;
  rateBps: number;
  termMonths: number;
  feeBps: number;
  monthlyPaymentCents: number;
  aprBps: number;
  totalInterestCents: number;
  totalCostCents: number;
  note: string;
  status: OfferStatus;
  currencyCode?: string;
  validUntil: string;
  createdAt: string;
  updatedAt: string;
}

export interface EventItem {
  id: number;
  actorRole: string;
  actorName: string;
  type: string;
  text: string;
  createdAt: string;
}

export interface Applicant {
  alias: string;
  name?: string;
  email?: string;
  location: string;
  occupation: string;
  employer: string;
  employmentType: string;
  monthlyIncomeCents: number;
  monthlyDebtsCents: number;
  dtiBps: number;
  headroomCents: number;
  creditBand: string;
}

export interface MarketItem extends RequestBase {
  applicant: Applicant;
  docsCount: number;
  docsKinds: DocumentKind[];
  docsUnlocked: boolean;
  canClaim: boolean;
  claimBlockReason: string | null;
  canBid: boolean;
  bidBlockReason: string | null;
  hasActiveOffer: boolean;
  ownOfferId: number | null;
}

export interface BorrowerRequestDetail {
  role: 'borrower';
  request: RequestBase;
  offers: Offer[];
  acceptedOfferId: number | null;
  documents: DocumentMeta[];
  events: EventItem[];
}

export interface LenderRequestDetail {
  role: 'lender';
  request: RequestBase & {
    applicant: Applicant;
    docsCount: number;
    acceptedLenderName: string | null;
  };
  documents: {
    access: boolean;
    reason: string;
    count: number;
    kinds: DocumentKind[];
    items: DocumentMeta[];
  };
  canClaim: boolean;
  claimBlockReason: string | null;
  canBid: boolean;
  bidBlockReason: string | null;
  ownOffer: Offer | null;
}

export type RequestDetail = BorrowerRequestDetail | LenderRequestDetail;

export interface RequestCard extends RequestBase {
  offersCount: number;
  totalOffers: number;
  bestOffer: {
    id: number;
    aprBps: number;
    rateBps: number;
    monthlyPaymentCents: number;
    amountCents: number;
    termMonths: number;
    lenderName: string;
  } | null;
  acceptedOffer: {
    id: number;
    lender: Institution;
    amountCents: number;
    aprBps: number;
    monthlyPaymentCents: number;
    termMonths: number;
  } | null;
}

export interface RecentOffer extends Offer {
  request: { id: number; ref: string; title: string };
}

export interface BorrowerDashboardData {
  profile: Profile;
  documents: DocumentMeta[];
  documentsCount: number;
  requests: RequestCard[];
  recentOffers: RecentOffer[];
  totalOffers: number;
}

export interface ProposalItem extends Offer {
  request: {
    id: number;
    ref: string;
    title: string;
    purposeCategory: string;
    amountCents: number;
    termMonths: number;
    status: RequestStatus;
    expiresAt: string;
    applicantAlias: string;
  } | null;
}

export interface LenderDashboardData {
  institution: Institution;
  stats: {
    liveRequests: number;
    unclaimedFirstLooks: number;
    claimable: number;
    liveProposals: number;
    acceptedProposals: number;
    totalProposals: number;
    fundedVolumeCents: number;
    winRateBps: number;
  };
  firstLookHeld: MarketItem[];
  freshRequests: MarketItem[];
  proposals: ProposalItem[];
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string;
  link: string;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationsData {
  notifications: NotificationItem[];
  unreadCount: number;
}

export interface PublicStats {
  activeRequests: number;
  institutions: number;
  offersSubmitted: number;
  fundedVolumeCents: number;
}

export interface ClosingSignature {
  id: number;
  signerRole: 'borrower' | 'lender';
  signerName: string;
  signerEmail: string;
  signatureHash: string;
  documentVersion: string;
  createdAt: string;
}

export interface RepaymentInstallment {
  number: number;
  dueDate: string;
  paymentCents: number;
  principalCents: number;
  interestCents: number;
  balanceCents: number;
}

export interface ClosingChecklistItem {
  key: string;
  label: string;
  done: boolean;
  detail: string;
}

export interface ClosingAuditEntry {
  id: number;
  actorRole: string;
  actorName: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface ClosingPayload {
  id: number;
  requestId: number;
  offerId: number;
  status: 'in_progress' | 'completed';
  completed: boolean;
  completedAt: string | null;
  nextStep: string;
  progress: { done: number; total: number };
  checklist: ClosingChecklistItem[];
  request: { id: number; ref: string; title: string; currencyCode: string };
  terms: {
    amountCents: number; rateBps: number; termMonths: number; feeBps: number;
    monthlyPaymentCents: number; aprBps: number; totalInterestCents: number; totalCostCents: number;
    currencyCode: string; validUntil: string;
  };
  parties: {
    borrower: { id: number; name: string; email: string };
    lender: { institutionId: number; name: string; type: string; accent: string; initials: string; verified: boolean; userId: number | null; userName: string; userEmail: string };
    payoutMethod: PayoutMethod | null;
  };
  signatures: ClosingSignature[];
  fundingProof: { id: number; title: string; originalName: string; mimeType: string; sizeBytes: number; scanStatus: string; createdAt: string } | null;
  fundingConfirmedAt: string | null;
  schedule: {
    id: number; currencyCode: string; principalCents: number; feeCents: number; totalInterestCents: number;
    monthlyPaymentCents: number; termMonths: number; firstDueDate: string; acknowledgedAt: string | null;
    installments: RepaymentInstallment[];
  } | null;
  documents?: { id: number; kind: string; title: string; originalName: string; mimeType: string; sizeBytes: number; uploadedBy: string; createdAt: string }[];
  fundsReceived?: { confirmedAt: string | null; note: string };
  audit: ClosingAuditEntry[];
  identity: {
    status: string; verified: boolean; note: string; submittedAt: string | null; reviewedAt: string | null;
  };
}

export interface ClosingResponse {
  closing: ClosingPayload;
  viewer: {
    role: 'borrower' | 'lender' | 'admin';
    canSignBorrower: boolean;
    canSignLender: boolean;
    canUploadFunding: boolean;
    canAcknowledgeSchedule: boolean;
    canAddClosingDocuments?: boolean;
    canConfirmFunds?: boolean;
  };
}

export interface Negotiation {
  id: number;
  offerId: number;
  requestId: number;
  lenderId: number;
  lender: { id: number; name: string; accent: string; initials: string };
  proposed: { amountCents: number; rateBps: number; termMonths: number; feeBps: number };
  currentOffer: {
    status: OfferStatus; amountCents: number; rateBps: number; termMonths: number; feeBps: number;
    aprBps: number; monthlyPaymentCents: number;
  };
  message: string;
  status: 'open' | 'accepted' | 'declined';
  responseMessage: string;
  respondedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Dispute {
  id: number;
  ref: string;
  requestId: number | null;
  offerId: number | null;
  requestRef?: string | null;
  requestTitle?: string | null;
  category: string;
  subject: string;
  description: string;
  status: string;
  priority: string;
  resolution?: string;
  createdAt: string;
  updatedAt?: string;
  messagesCount?: number;
}

export interface DisputeMessage {
  id: number;
  authorRole: string;
  authorName: string;
  body: string;
  createdAt: string;
  mine?: boolean;
}

export interface PayoutMethod {
  id: number;
  type: 'mobile_money' | 'bank';
  provider: string;
  accountName: string;
  accountNumberLast4: string;
  accountNumberMask: string;
  currencyCode: string;
  isDefault: boolean;
  createdAt?: string;
}

export interface PayoutOption {
  type: 'mobile_money' | 'bank';
  provider: string;
  hint: string;
}

export interface LegalDoc {
  slug: string;
  title: string;
  version: string;
  effectiveDate?: string;
  summary: string;
  sections?: { heading: string; paragraphs?: string[]; bullets?: string[] }[];
  reviewNotes?: string;
}

export interface SessionInfo {
  id: number;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string;
  device: string;
  userAgent: string;
  current: boolean;
}

export interface LoginEventInfo {
  id: number;
  status: string;
  ip: string;
  device: string;
  reason: string;
  createdAt: string;
  mine?: boolean;
}

export interface ConsentRecord {
  type: string;
  version: string;
  context: string;
  grantedAt: string;
  withdrawnAt: string | null;
  current: boolean;
}

export interface SecurityData {
  user: {
    id: number; name: string; email: string; role: Role; phone: string;
    emailVerified: boolean; twoFactorEnabled: boolean; createdAt: string; lastLoginAt: string | null;
  };
  sessions: SessionInfo[];
  loginEvents: LoginEventInfo[];
  consents: ConsentRecord[];
  twoFactor: { enabled: boolean; recoveryCodesRemaining: number };
}

export interface InstitutionVerification {
  id: number; name: string; slug: string; type: string; tagline: string; about: string;
  accent: string; initials: string; verified: boolean; suspended?: boolean;
  legalName: string; registrationNo: string; taxId: string; licenseNo: string; website: string;
  country: string; city: string; address: string; contactEmail: string; contactPhone: string;
  submittedAt: string | null; reviewedAt: string | null; verificationNotes: string;
  suspendedAt: string | null; suspendedReason: string;
  approvalStatus: 'approved' | 'pending' | 'suspended';
  requirements: { key: string; label: string; met: boolean }[];
  contacts: { id: number; name: string; roleTitle: string; email: string; phone: string; idNumber: string; approved: boolean; createdAt: string }[];
  documents: { id: number; kind: string; title: string; originalName: string; mimeType: string; sizeBytes: number; scanStatus: string; createdAt: string }[];
}
