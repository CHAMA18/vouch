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
  verified: boolean;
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
}

export interface DocumentMeta {
  id: number;
  kind: DocumentKind;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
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
  status: RequestStatus;
  firstLook: FirstLook;
  publishedAt: string;
  expiresAt: string;
  acceptedOfferId: number | null;
  acceptedAt: string | null;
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
