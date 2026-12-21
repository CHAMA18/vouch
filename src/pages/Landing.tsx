import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Check, ChevronRight, Clock3, Eye, FileCheck2, Gavel,
  Landmark, LockKeyhole, Scale, ShieldCheck, Timer, Trophy, X, Zap,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { HeroBackdrop } from '../components/HeroBackdrop';

const MARQUEE = [
  'Payslips, contracts, signed deals',
  'One file, every lender',
  '15 minutes for the first lender',
  'Then bidding opens to everyone',
  'Real offers with the full math',
  'No paid placement',
];

const OLD_WAY = [
  'Give the same details to five or six lenders',
  'Upload the same documents for every application',
  'Wait days for a rate and a yes or no',
  'Accept the one offer that comes back',
];

const NEW_WAY = [
  'Build one proof file you can reuse',
  'Publish the amount and term you want',
  'Read every offer with APR and total cost',
  'Accept one offer and close the request',
];

const STEPS = [
  {
    number: '01',
    title: 'Build your proof file.',
    copy: 'Add a payslip, employment contract, signed client deal, or bank statement. Keep up to 30 documents in your vault and pick up to six for each request. Lenders see only the files you attach to that request.',
  },
  {
    number: '02',
    title: 'Publish. The first look starts.',
    copy: 'Set the amount, term, and what the money is for. The first registered lender to claim your request gets 15 minutes to read the file and send the opening offer. After that, every registered lender can bid.',
  },
  {
    number: '03',
    title: 'Compare offers on the same terms.',
    copy: 'Every proposal shows the interest rate, APR including the origination fee, monthly payment, total interest, and total cost, calculated the same way. No ranges and no teaser rates. If the terms change, the numbers change with them.',
  },
  {
    number: '04',
    title: 'Accept one offer. The rest close.',
    copy: 'When you accept, the request is funded and every other live proposal is declined at once. The winning lender keeps access to the documents for closing. Everyone else loses access.',
  },
];

const TRUST_CARDS = [
  {
    icon: ShieldCheck,
    title: 'Private document vault',
    copy: 'Your files are stored in a private vault, not a public folder. Every download checks your account, your role, and the state of the request.',
  },
  {
    icon: Eye,
    title: 'You choose what to attach',
    copy: 'Keep up to 30 documents in your vault and attach up to six to each request. Lenders see the files on that request and an anonymized profile, not your name or email.',
  },
  {
    icon: Scale,
    title: 'The same math on every offer',
    copy: 'Each offer shows the interest rate, APR including the origination fee, monthly payment, total interest, and total cost. You can compare them line by line.',
  },
  {
    icon: Gavel,
    title: 'No paid placement',
    copy: 'Lenders cannot pay to rank higher, open a request early, or hide another lender’s offer. The first to claim gets 15 minutes. After that, everyone bids on the same terms.',
  },
];

function Reveal({ children, delay = 0, className = '' }: { children: React.ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 26 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-70px' }}
      transition={{ duration: 0.65, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

function Nav() {
  return (
    <header className="absolute inset-x-0 top-0 z-40">
      <div className="mx-auto flex h-20 max-w-[1320px] items-center justify-between px-5 sm:px-8">
        <Logo />
        <nav className="hidden items-center gap-8 lg:flex" aria-label="Main navigation">
          <a href="#why" className="text-[13px] font-bold text-cream/60 transition hover:text-cream">Why Vouch</a>
          <a href="#how-it-works" className="text-[13px] font-bold text-cream/60 transition hover:text-cream">How it works</a>
          <a href="#lenders" className="text-[13px] font-bold text-cream/60 transition hover:text-cream">For lenders</a>
          <a href="#security" className="text-[13px] font-bold text-cream/60 transition hover:text-cream">Security</a>
        </nav>
        <div className="flex items-center gap-2 sm:gap-3">
          <Link to="/auth" className="hidden rounded-full px-4 py-2 text-[13px] font-bold text-cream/70 transition hover:text-cream sm:inline-flex">
            Log in
          </Link>
          <Link to="/auth?mode=signup&role=borrower" className="btn btn-lime btn-sm sm:min-h-[44px] sm:px-5">
            Start a request <ArrowUpRight size={15} strokeWidth={2.4} />
          </Link>
        </div>
      </div>
    </header>
  );
}

function HeroVisual() {
  return (
    <motion.div
      className="mx-auto w-full max-w-[560px] lg:max-w-none"
      initial={{ opacity: 0, y: 32, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.85, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="relative pb-10">
      <div className="absolute -inset-10 rounded-full bg-lime/10 blur-3xl" aria-hidden="true" />
      <div className="relative rounded-[10px] border border-white/10 bg-white/[0.045] p-3 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-4">
        <div className="rounded-[6px] border border-white/[0.06] bg-[#0B1A14] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.11em] text-cream/70">
              <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Request preview · ZMW
            </span>
            <span className="font-mono text-[10.5px] tracking-[0.08em] text-cream/35">VCH-••••••</span>
          </div>

          <div className="mt-5 flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow text-cream/35">Debt consolidation · 36 months</p>
              <p className="mt-2 text-[40px] font-extrabold leading-none tracking-[-0.055em] text-cream sm:text-[46px]">K18,000</p>
            </div>
            <div className="mb-1 hidden text-right sm:block">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-cream/35">Proof attached</p>
              <p className="mt-1 text-[12px] font-bold text-cream/70">Payslip · Contract · Deal</p>
            </div>
          </div>

          <div className="mt-5 space-y-2.5">
            <div className="relative rounded-[6px] bg-cream p-4 text-ink shadow-xl sm:p-5">
              <div className="absolute -top-2.5 right-4 rounded-full bg-lime px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em]">Best APR</div>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-[#3157D5] text-[10.5px] font-extrabold text-white">CU</span>
                <div>
                  <p className="text-[13px] font-extrabold leading-tight tracking-[-0.015em]">Credit union offer</p>
                  <p className="mt-0.5 flex items-center gap-1 text-[10.5px] font-bold text-ink/45"><BadgeCheck size={12} /> Registered lender</p>
                </div>
              </div>
              <div className="mt-4 flex items-end justify-between gap-3">
                <div>
                  <p className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink/40">APR incl. fees</p>
                  <p className="mt-1 text-[29px] font-extrabold leading-none tracking-[-0.05em]">9.89%</p>
                </div>
                <div className="text-right">
                  <p className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink/40">Monthly</p>
                  <p className="mt-1 text-[22px] font-extrabold leading-none tracking-[-0.04em]">K574</p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-ink/10 pt-3 text-[11px] font-bold text-ink/50">
                <span>K18,000 funded · 36 months</span><span>1.0% fee</span>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-[6px] border border-white/[0.07] bg-white/[0.045] px-4 py-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-[#2E6B55] text-[9.5px] font-extrabold text-white">NB</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-extrabold text-cream">National bank</p>
                <p className="text-[10.5px] font-medium text-cream/40">K18,000 · 36 months · 1.5% fee</p>
              </div>
              <div className="text-right">
                <p className="text-[17px] font-extrabold leading-none tracking-[-0.035em] text-cream">11.44%</p>
                <p className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.08em] text-cream/35">APR · K584/mo</p>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-[6px] border border-white/[0.07] bg-white/[0.045] px-4 py-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-coral text-[9.5px] font-extrabold text-ink">DL</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-extrabold text-cream">Digital lender</p>
                <p className="text-[10.5px] font-medium text-cream/40">K17,500 · 36 months · 2.0% fee</p>
              </div>
              <div className="text-right">
                <p className="text-[17px] font-extrabold leading-none tracking-[-0.035em] text-cream">11.09%</p>
                <p className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.08em] text-cream/35">APR · K562/mo</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="float-slow absolute -right-2 top-8 hidden items-center gap-2.5 rounded-[6px] border border-white/15 bg-ink/90 px-3.5 py-3 shadow-2xl backdrop-blur-xl sm:flex lg:-right-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-lime text-ink"><Timer size={17} strokeWidth={2.4} /></span>
        <div>
          <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/40">First look window</p>
          <p className="num mt-0.5 text-[15px] font-extrabold tracking-[-0.02em] text-cream">12:48 <span className="text-[10.5px] font-bold text-cream/40">to bid first</span></p>
        </div>
      </div>

      <div className="float-slow absolute -left-3 top-32 hidden h-[84px] w-[84px] -rotate-6 flex-col items-center justify-center rounded-full bg-lime text-ink shadow-2xl sm:flex lg:-left-7" style={{ animationDelay: '1.4s' }}>
        <span className="text-[24px] font-extrabold leading-none tracking-[-0.05em]">3</span>
        <span className="mt-0.5 text-center text-[8.5px] font-extrabold uppercase leading-tight tracking-[0.1em]">Open offers</span>
      </div>

      <div className="float-slow absolute -bottom-1 right-3 flex items-center gap-2.5 rounded-[6px] bg-lime px-4 py-3 text-ink shadow-2xl sm:right-8" style={{ animationDelay: '0.7s' }}>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-lime"><Check size={16} strokeWidth={3} /></span>
        <div>
          <p className="text-[11.5px] font-extrabold leading-tight tracking-[-0.015em]">Offer accepted. Request funded.</p>
          <p className="mt-0.5 text-[10px] font-bold text-ink/55">Every other live proposal closes at once.</p>
        </div>
      </div>

      </div>
      <p className="mt-4 text-center text-[10px] font-bold uppercase tracking-[0.16em] text-cream/25">Borrower workspace preview</p>
    </motion.div>
  );
}

function Hero() {
  return (
    <>
      <section id="main-content" tabIndex={-1} className="grain relative isolate overflow-hidden bg-ink pb-20 pt-28 text-cream outline-none sm:pt-36 lg:pb-28 lg:pt-40">
        <HeroBackdrop />

        <div className="relative mx-auto grid max-w-[1320px] items-center gap-14 px-5 sm:px-8 lg:grid-cols-[1.04fr_0.96fr] lg:gap-12">
          <div>
            <motion.div
              className="inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-cream/70 backdrop-blur"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" />
              A personal loan marketplace
            </motion.div>

            <motion.h1
              className="display mt-7 text-[clamp(2.75rem,10vw,5.75rem)] tracking-[-0.05em] text-cream lg:text-[clamp(2.9rem,6.9vw,5.75rem)]"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="block">Make lenders</span>
              <span className="block"><em className="text-lime">compete</em> for</span>
              <span className="block">your next loan.</span>
            </motion.h1>

            <motion.p
              className="mt-7 max-w-[540px] text-[16px] font-medium leading-[1.7] text-cream/60 sm:text-[17px]"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              Upload your payslip, employment contract, or a signed client deal. Registered lenders review the same file and send written offers with the rate, APR, monthly payment, and total cost. Accept the one that fits. The first offer you accept closes the request.
            </motion.p>

            <motion.div
              className="mt-9 flex flex-wrap items-center gap-3"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <Link to="/auth?mode=signup&role=borrower" className="btn btn-lime btn-lg">
                Start a request <ArrowUpRight size={18} strokeWidth={2.5} />
              </Link>
              <Link to="/auth?role=lender" className="btn btn-lg border border-white/15 bg-white/[0.04] text-cream backdrop-blur transition hover:border-white/30 hover:bg-white/10">
                <Landmark size={17} /> I’m a lender
              </Link>
            </motion.div>

            <motion.dl
              className="mt-11 grid max-w-[500px] grid-cols-3 gap-5 border-t border-white/10 pt-6"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.7, delay: 0.36 }}
            >
              <div>
                <dt className="text-[24px] font-extrabold leading-none tracking-[-0.045em] text-cream">15 min</dt>
                <dd className="mt-2 text-[11.5px] font-semibold leading-snug text-cream/40">First look for the first registered lender to claim the request</dd>
              </div>
              <div>
                <dt className="text-[24px] font-extrabold leading-none tracking-[-0.045em] text-cream">1 file</dt>
                <dd className="mt-2 text-[11.5px] font-semibold leading-snug text-cream/40">Your proof, shared with every lender you choose to show</dd>
              </div>
              <div>
                <dt className="text-[24px] font-extrabold leading-none tracking-[-0.045em] text-cream">K0</dt>
                <dd className="mt-2 text-[11.5px] font-semibold leading-snug text-cream/40">What borrowers pay to publish and compare offers</dd>
              </div>
            </motion.dl>
          </div>

          <HeroVisual />
        </div>
      </section>

      <div className="relative z-10 overflow-hidden border-y border-ink/10 bg-lime py-3.5 text-ink" aria-hidden="true">
        <div className="marquee-track flex">
          {[0, 1].map((copy) => (
            <div key={copy} className="flex shrink-0 items-center">
              {MARQUEE.map((item) => (
                <span key={`${copy}-${item}`} className="flex items-center text-[11px] font-extrabold uppercase tracking-[0.15em]">
                  <span className="px-6">{item}</span>
                  <span className="h-1.5 w-1.5 rounded-full bg-ink/40" aria-hidden="true" />
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Why() {
  return (
    <section id="why" className="relative scroll-mt-20 bg-paper py-24 text-ink sm:py-32">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <Reveal className="grid gap-8 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="eyebrow text-ink/40">Why Vouch</p>
            <h2 className="display mt-4 text-[clamp(2.5rem,5.2vw,4.8rem)]">
              You should not have to ask five lenders for the <em className="text-moss">same loan.</em>
            </h2>
          </div>
          <div className="lg:col-span-5 lg:pb-1">
            <p className="max-w-md text-[15px] font-medium leading-[1.75] text-ink/55">
              Most loan shopping means filling out the same forms at five different banks and waiting to hear who will take you. Vouch turns that around. You put the facts in one place. Lenders decide whether they want your business, and they put their price in writing.
            </p>
          </div>
        </Reveal>

        <div className="relative mt-14 grid gap-4 md:grid-cols-2 lg:gap-5">
          <Reveal>
            <div className="h-full rounded-[10px] border border-ink/10 bg-[#ECE6D8] p-6 sm:p-8">
              <div className="flex items-center justify-between gap-3">
                <span className="eyebrow text-ink/40">Without Vouch</span>
                <span className="rounded-full border border-ink/10 px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/40">5+ applications</span>
              </div>
              <h3 className="mt-5 text-[27px] font-extrabold leading-[1.08] tracking-[-0.04em] text-ink/80">You apply, then wait.</h3>
              <ul className="mt-7 space-y-0">
                {OLD_WAY.map((item, index) => (
                  <li key={item} className={`flex items-center gap-3.5 py-4 ${index < OLD_WAY.length - 1 ? 'border-b border-ink/10' : ''}`}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/40"><X size={15} strokeWidth={2.4} /></span>
                    <span className="text-[14px] font-semibold text-ink/55">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>

          <Reveal delay={0.1}>
            <div className="relative h-full overflow-hidden rounded-[10px] bg-ink p-6 text-cream shadow-lift sm:p-8">
              <div className="absolute -right-16 -top-16 h-52 w-52 rounded-full bg-lime/15 blur-3xl" aria-hidden="true" />
              <div className="relative flex items-center justify-between gap-3">
                <span className="eyebrow text-lime">With Vouch</span>
                <span className="rounded-full bg-lime px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink">1 request</span>
              </div>
              <h3 className="relative mt-5 text-[27px] font-extrabold leading-[1.08] tracking-[-0.04em] text-cream">Lenders make their case to you.</h3>
              <ul className="relative mt-7 space-y-0">
                {NEW_WAY.map((item, index) => (
                  <li key={item} className={`flex items-center gap-3.5 py-4 ${index < NEW_WAY.length - 1 ? 'border-b border-white/10' : ''}`}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-lime text-ink"><Check size={15} strokeWidth={2.8} /></span>
                    <span className="text-[14px] font-bold text-cream/90">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>

          <div className="absolute left-1/2 top-1/2 hidden h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-4 border-paper bg-coral text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink shadow-lg md:flex">
            vs
          </div>
        </div>
      </div>
    </section>
  );
}

function StepOneVisual() {
  const docs = [
    { kind: 'Payslip', meta: 'November 2026 · PDF', color: 'bg-lime' },
    { kind: 'Employment contract', meta: 'Signed PDF', color: 'bg-sky' },
    { kind: 'Signed client deal', meta: 'Signed PDF', color: 'bg-[#FFD8CB]' },
  ];
  return (
    <div className="relative mt-auto rounded-[6px] border border-ink/[0.07] bg-paper p-3.5">
      <div className="mb-2.5 flex items-center justify-between px-1">
        <span className="eyebrow text-ink/35">Proof file</span>
        <span className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#1F7A48]"><BadgeCheck size={12} /> Ready to share</span>
      </div>
      <div className="space-y-2">
        {docs.map((doc) => (
          <div key={doc.kind} className="flex items-center gap-3 rounded-[5px] bg-white px-3 py-2.5 shadow-sm">
            <span className={`flex h-8 w-8 items-center justify-center rounded-[4px] ${doc.color} text-ink`}><FileCheck2 size={15} strokeWidth={2.2} /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-extrabold tracking-[-0.01em]">{doc.kind}</p>
              <p className="text-[10.5px] font-semibold text-ink/40">{doc.meta}</p>
            </div>
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-lime"><Check size={12} strokeWidth={3} /></span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StepTwoVisual() {
  return (
    <div className="mt-auto grid grid-cols-[auto_1fr] items-center gap-5 rounded-[6px] border border-ink/[0.07] bg-paper p-4">
      <div className="relative flex h-[116px] w-[116px] items-center justify-center rounded-full" style={{ background: 'conic-gradient(#C8F169 0deg 290deg, rgba(8,18,14,0.09) 290deg 360deg)' }}>
        <div className="flex h-[92px] w-[92px] flex-col items-center justify-center rounded-full bg-paper">
          <span className="num text-[25px] font-extrabold leading-none tracking-[-0.04em]">15:00</span>
          <span className="mt-1 text-[8.5px] font-extrabold uppercase tracking-[0.12em] text-ink/40">First look</span>
        </div>
      </div>
      <div className="space-y-2.5">
        <div className="rounded-[4px] bg-white px-3 py-2.5 shadow-sm">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink/35">00:00</p>
          <p className="mt-0.5 text-[12px] font-extrabold">First lender claims</p>
        </div>
        <div className="rounded-[4px] bg-ink px-3 py-2.5 text-cream">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-lime">15:00</p>
          <p className="mt-0.5 text-[12px] font-extrabold">Everyone can bid</p>
        </div>
      </div>
    </div>
  );
}

function StepThreeVisual() {
  const rows = [
    { initials: 'CU', bg: '#3157D5', name: 'Credit union', apr: '9.89%', monthly: 'K574/mo', best: true },
    { initials: 'DL', bg: '#FF6B45', name: 'Digital lender', apr: '11.09%', monthly: 'K562/mo', best: false },
    { initials: 'NB', bg: '#163C2E', name: 'National bank', apr: '11.44%', monthly: 'K584/mo', best: false },
  ];
  return (
    <div className="mt-auto rounded-[6px] border border-ink/[0.07] bg-paper p-3.5">
      <div className="mb-2.5 flex items-center justify-between px-1">
        <span className="eyebrow text-ink/35">Proposals</span>
        <span className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink/35">Sorted by APR</span>
      </div>
      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.name} className={`flex items-center gap-3 rounded-[5px] px-3 py-2.5 shadow-sm ${row.best ? 'bg-ink text-cream' : 'bg-white'}`}>
            <span className="flex h-8 w-8 items-center justify-center rounded-[4px] text-[9.5px] font-extrabold text-white" style={{ backgroundColor: row.bg }}>{row.initials}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-extrabold">{row.name}</p>
              <p className={`text-[10px] font-bold ${row.best ? 'text-cream/45' : 'text-ink/40'}`}>{row.monthly}</p>
            </div>
            <span className={`num text-[15px] font-extrabold tracking-[-0.03em] ${row.best ? 'text-lime' : ''}`}>{row.apr}</span>
            {row.best && <span className="rounded-full bg-lime px-2 py-0.5 text-[8.5px] font-extrabold uppercase tracking-[0.08em] text-ink">Best</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function StepFourVisual() {
  return (
    <div className="mt-auto flex flex-col gap-3 rounded-[6px] bg-ink p-4 text-cream sm:flex-row sm:items-center">
      <div className="flex flex-1 items-center gap-3 rounded-[5px] bg-white/[0.06] p-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-lime text-ink"><Trophy size={20} strokeWidth={2.2} /></span>
        <div className="min-w-0">
          <p className="text-[12.5px] font-extrabold tracking-[-0.015em]">Credit union offer accepted</p>
          <p className="mt-0.5 text-[10.5px] font-semibold text-cream/45">9.89% APR · K574/mo · 36 months</p>
        </div>
      </div>
      <div className="flex items-center justify-center gap-2 rounded-[5px] border border-dashed border-white/15 px-4 py-3 text-[11px] font-bold text-cream/55">
        <Zap size={14} className="text-lime" /> Other offers closed
      </div>
    </div>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" className="relative scroll-mt-20 overflow-hidden border-y border-ink/[0.07] bg-cream py-24 text-ink sm:py-32">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <Reveal className="max-w-3xl">
          <p className="eyebrow text-ink/40">How it works</p>
          <h2 className="display mt-4 text-[clamp(2.7rem,5.6vw,5rem)]">
            Four steps from proof to <em className="text-moss">funded.</em>
          </h2>
          <p className="mt-6 max-w-xl text-[15px] font-medium leading-[1.75] text-ink/55">
            A request takes about three minutes to set up. Here is what happens after you press publish.
          </p>
        </Reveal>

        <div className="mt-13 grid gap-4 lg:grid-cols-12 lg:gap-5">
          <Reveal className="lg:col-span-7">
            <article className="flex h-full min-h-[350px] flex-col rounded-[10px] border border-ink/[0.08] bg-paper p-6 transition duration-300 hover:-translate-y-1 hover:shadow-soft sm:p-8">
              <div className="flex items-start justify-between">
                <span className="eyebrow rounded-full border border-ink/10 bg-white px-3 py-1.5 text-ink/45">Step {STEPS[0].number}</span>
                <LockKeyhole size={18} className="text-ink/25" />
              </div>
              <h3 className="display mt-5 text-[34px] leading-[1] sm:text-[40px]">{STEPS[0].title}</h3>
              <p className="mt-3 max-w-lg text-[14px] font-medium leading-[1.7] text-ink/55">{STEPS[0].copy}</p>
              <div className="mt-6">
                <StepOneVisual />
              </div>
            </article>
          </Reveal>

          <Reveal delay={0.08} className="lg:col-span-5">
            <article className="flex h-full min-h-[350px] flex-col rounded-[10px] border border-ink/[0.08] bg-paper p-6 transition duration-300 hover:-translate-y-1 hover:shadow-soft sm:p-8">
              <div className="flex items-start justify-between">
                <span className="eyebrow rounded-full border border-ink/10 bg-white px-3 py-1.5 text-ink/45">Step {STEPS[1].number}</span>
                <Clock3 size={18} className="text-ink/25" />
              </div>
              <h3 className="display mt-5 text-[34px] leading-[1] sm:text-[40px]">{STEPS[1].title}</h3>
              <p className="mt-3 text-[14px] font-medium leading-[1.7] text-ink/55">{STEPS[1].copy}</p>
              <div className="mt-6">
                <StepTwoVisual />
              </div>
            </article>
          </Reveal>

          <Reveal delay={0.05} className="lg:col-span-5">
            <article className="flex h-full min-h-[350px] flex-col rounded-[10px] border border-ink/[0.08] bg-paper p-6 transition duration-300 hover:-translate-y-1 hover:shadow-soft sm:p-8">
              <div className="flex items-start justify-between">
                <span className="eyebrow rounded-full border border-ink/10 bg-white px-3 py-1.5 text-ink/45">Step {STEPS[2].number}</span>
                <Scale size={18} className="text-ink/25" />
              </div>
              <h3 className="display mt-5 text-[34px] leading-[1] sm:text-[40px]">{STEPS[2].title}</h3>
              <p className="mt-3 text-[14px] font-medium leading-[1.7] text-ink/55">{STEPS[2].copy}</p>
              <div className="mt-6">
                <StepThreeVisual />
              </div>
            </article>
          </Reveal>

          <Reveal delay={0.12} className="lg:col-span-7">
            <article className="flex h-full min-h-[350px] flex-col rounded-[10px] border border-ink/[0.08] bg-paper p-6 transition duration-300 hover:-translate-y-1 hover:shadow-soft sm:p-8">
              <div className="flex items-start justify-between">
                <span className="eyebrow rounded-full border border-ink/10 bg-white px-3 py-1.5 text-ink/45">Step {STEPS[3].number}</span>
                <Trophy size={18} className="text-ink/25" />
              </div>
              <h3 className="display mt-5 text-[34px] leading-[1] sm:text-[40px]">{STEPS[3].title}</h3>
              <p className="mt-3 max-w-lg text-[14px] font-medium leading-[1.7] text-ink/55">{STEPS[3].copy}</p>
              <div className="mt-6">
                <StepFourVisual />
              </div>
            </article>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

function FirstLook() {
  const rows = [
    { time: '00:00', title: 'Request goes live', copy: 'Every registered lender sees the amount, term, and a short summary.', tone: 'bg-white/[0.06] text-cream', dot: 'bg-cream/30' },
    { time: '00:00+', title: 'First lender claims', copy: 'They can open the documents and get 15 minutes to read them and make the opening offer.', tone: 'bg-lime text-ink', dot: 'bg-ink' },
    { time: '15:00', title: 'Bidding opens', copy: 'Every other registered lender can now submit or update one proposal.', tone: 'bg-white/[0.06] text-cream', dot: 'bg-sky' },
    { time: 'Accepted', title: 'First accepted offer wins', copy: 'The request closes at once. Every other live proposal is declined.', tone: 'bg-white/[0.06] text-cream', dot: 'bg-coral' },
  ];
  return (
    <section id="first-look" className="scroll-mt-20 bg-paper py-6 text-ink sm:py-10">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <Reveal>
          <div className="grain relative overflow-hidden rounded-[10px] bg-ink px-6 py-10 text-cream sm:px-10 sm:py-14 lg:px-14">
            <div className="bg-grid-dark absolute inset-0 opacity-60" aria-hidden="true" />
            <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-lime/15 blur-[100px]" aria-hidden="true" />
            <div className="relative grid gap-12 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-6">
                <span className="inline-flex items-center gap-2 rounded-full border border-lime/25 bg-lime/10 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.13em] text-lime">
                  <Timer size={13} /> The 15-minute rule
                </span>
                <h2 className="display mt-6 text-[clamp(2.5rem,4.8vw,4.5rem)] text-cream">
                  <span className="block">First to claim:</span>
                  <span className="block">15 minutes.</span>
                  <span className="block"><em className="text-lime">Then everyone</em></span>
                  <span className="block">can bid.</span>
                </h2>
                <p className="mt-6 max-w-lg text-[15px] font-medium leading-[1.75] text-cream/55">
                  The first lender to claim a new request gets 15 minutes alone with the documents and the first chance to bid. When the window ends, bidding opens to every registered lender on Vouch.
                </p>
                <ul className="mt-8 space-y-3.5">
                  {[
                    'The first registered lender to claim gets 15 minutes of exclusive access',
                    'When the window ends, every registered lender can submit or update one proposal',
                    'You decide when to accept, and the first accepted offer closes the request',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-3 text-[13.5px] font-bold text-cream/85">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime text-ink"><Check size={12} strokeWidth={3} /></span>
                      {item}
                    </li>
                  ))}
                </ul>
                <p className="mt-8 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-cream/35">
                  <Gavel size={13} /> Lenders cannot pay for earlier access or a better position.
                </p>
              </div>

              <div className="lg:col-span-6">
                <div className="rounded-[10px] border border-white/10 bg-white/[0.045] p-3 backdrop-blur-xl sm:p-4">
                  <div className="rounded-[6px] border border-white/[0.06] bg-[#0B1A14] p-4 sm:p-6">
                    <div className="mb-5 flex items-center justify-between">
                      <div>
                        <p className="eyebrow text-cream/35">From publish to accepted</p>
                        <p className="mt-1.5 text-[15px] font-extrabold tracking-[-0.02em] text-cream">New loan request</p>
                      </div>
                      <span className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-lime">
                        <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Open
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {rows.map((row, index) => (
                        <div key={row.title} className={`relative flex items-start gap-3.5 rounded-[6px] px-4 py-4 ${row.tone}`}>
                          <div className="flex flex-col items-center pt-1">
                            <span className={`h-2.5 w-2.5 rounded-full ${row.dot}`} />
                            {index < rows.length - 1 && <span className="mt-1 h-8 w-px bg-current opacity-15" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-[13px] font-extrabold tracking-[-0.015em]">{row.title}</p>
                              <span className={`num shrink-0 font-mono text-[10px] font-medium uppercase tracking-[0.06em] ${row.tone.includes('bg-lime') ? 'text-ink/60' : 'text-cream/35'}`}>{row.time}</span>
                            </div>
                            <p className={`mt-1 text-[11.5px] font-medium leading-relaxed ${row.tone.includes('bg-lime') ? 'text-ink/65' : 'text-cream/45'}`}>{row.copy}</p>
                            {index === 1 && (
                              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink/10">
                                <div className="shimmer h-full w-[78%] rounded-full bg-ink" />
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-5 flex items-center justify-between rounded-[6px] border border-white/[0.07] bg-white/[0.035] px-4 py-3">
                      <p className="text-[11px] font-bold text-cream/45">Nothing is final until you accept an offer.</p>
                      <span className="flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-lime"><ShieldCheck size={13} /> One accepted offer</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function LenderMock() {
  const deals = [
    { alias: 'Applicant #7Y9N', title: 'Kitchen and bath refresh', amount: 'K12,500', meta: '36 months · 780–850 band', state: 'claim' },
    { alias: 'Applicant #4W2D', title: 'Second studio and lighting kit', amount: 'K22,000', meta: '48 months · 700–739 band', state: 'claim' },
    { alias: 'Applicant #2M4Q', title: 'Consolidate two credit cards', amount: 'K18,000', meta: '36 months · 740–779 band', state: 'open' },
  ];
  return (
    <div className="mx-auto max-w-[570px]">
      <div className="relative pb-12">
      <div className="absolute -inset-5 rounded-[12px] bg-sky/45 blur-2xl" aria-hidden="true" />
      <div className="relative rounded-[10px] border border-ink/10 bg-ink p-3 shadow-lift">
        <div className="rounded-[6px] bg-paper p-4 text-ink sm:p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="eyebrow text-ink/35">Deal market</p>
              <p className="mt-1 text-[17px] font-extrabold tracking-[-0.03em]">Fresh requests</p>
            </div>
            <span className="flex items-center gap-2 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/55">
              <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#31A05F]" /> 3 new
            </span>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2">
            {[
              ['Funded volume', 'K9,000'],
              ['Win rate', '50%'],
              ['Open proposals', '1'],
            ].map(([label, value]) => (
              <div key={label} className="rounded-[5px] border border-ink/[0.07] bg-white/65 px-3 py-2.5">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.09em] text-ink/35">{label}</p>
                <p className="mt-1 text-[16px] font-extrabold tracking-[-0.035em]">{value}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 space-y-2">
            {deals.map((deal) => (
              <div key={deal.alias} className="rounded-[6px] border border-ink/[0.07] bg-white p-3.5 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink/35">{deal.alias}</p>
                    <p className="mt-1 truncate text-[13px] font-extrabold tracking-[-0.015em]">{deal.title}</p>
                    <p className="mt-1 text-[10.5px] font-semibold text-ink/40">{deal.meta}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[20px] font-extrabold leading-none tracking-[-0.045em]">{deal.amount}</p>
                    <p className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.08em] text-ink/35">Requested</p>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-ink/[0.07] pt-3">
                  <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-ink/40">
                    {deal.state === 'claim' ? <><LockKeyhole size={12} /> 3 documents locked</> : <><Eye size={12} /> Documents open</>}
                  </span>
                  {deal.state === 'claim' ? (
                    <span className="rounded-full bg-lime px-3 py-1.5 text-[10px] font-extrabold text-ink">Claim 15-min first look</span>
                  ) : (
                    <span className="rounded-full bg-ink px-3 py-1.5 text-[10px] font-extrabold text-cream">Open bidding</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="float-slow absolute -bottom-1 right-2 -rotate-2 rounded-[6px] border border-ink/10 bg-lime px-4 py-3 text-ink shadow-xl sm:right-5">
        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-ink/55">First look held by you</p>
        <p className="mt-0.5 flex items-center gap-2 text-[19px] font-extrabold tracking-[-0.035em]"><Timer size={17} /> 14:32 <span className="text-[11px] font-bold text-ink/55">to bid first</span></p>
      </div>
      </div>
      <p className="mt-3 text-center text-[10px] font-bold uppercase tracking-[0.16em] text-ink/30">Lender workspace preview</p>
    </div>
  );
}

function ForLenders() {
  const features = [
    { icon: BadgeCheck, title: 'Income and employment, laid out up front', copy: 'Payslips, employment contracts, signed deals, and bank statements arrive with the request, alongside the borrower’s stated monthly income, debts, DTI, and credit band.' },
    { icon: Timer, title: '15 minutes with the full file', copy: 'The first registered lender to claim gets 15 minutes of exclusive access and the opening move. After that, bidding opens to every registered lender.' },
    { icon: Gavel, title: 'One proposal, every number worked out', copy: 'Enter amount, rate, term, and fee. Vouch calculates the monthly payment, APR, total interest, and total cost before you submit. You can update your proposal while the request is open.' },
  ];
  return (
    <section id="lenders" className="scroll-mt-20 border-b border-ink/[0.07] bg-cream py-24 text-ink sm:py-32">
      <div className="mx-auto grid max-w-[1240px] items-center gap-14 px-5 sm:px-8 lg:grid-cols-2 lg:gap-16">
        <Reveal className="order-2 lg:order-1">
          <LenderMock />
        </Reveal>

        <Reveal delay={0.08} className="order-1 lg:order-2">
          <p className="eyebrow text-ink/40">For banks, credit unions & digital lenders</p>
          <h2 className="display mt-4 text-[clamp(2.5rem,4.8vw,4.4rem)]">
            <span className="block">The file is</span>
            <span className="block">on the table.</span>
            <span className="block"><em className="text-moss">Now price it.</em></span>
          </h2>
          <p className="mt-6 max-w-xl text-[15px] font-medium leading-[1.75] text-ink/55">
            You see the income, employment, debts, and credit band each borrower reports, plus the exact documents attached to the request. No shared lead form and no duplicate applications. Claim a fresh request, read the file, and put your terms in front of a borrower who is ready to compare offers.
          </p>

          <div className="mt-9 space-y-6">
            {features.map((feature) => {
              const Icon = feature.icon;
              return (
                <div key={feature.title} className="flex gap-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] border border-ink/10 bg-paper text-ink"><Icon size={19} strokeWidth={2.2} /></span>
                  <div>
                    <h3 className="text-[15px] font-extrabold tracking-[-0.025em]">{feature.title}</h3>
                    <p className="mt-1 max-w-md text-[13px] font-medium leading-[1.65] text-ink/50">{feature.copy}</p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-10 flex flex-wrap items-center gap-3">
            <Link to="/auth?mode=signup&role=lender" className="btn btn-primary btn-lg">
              Join as a lender <ArrowUpRight size={18} strokeWidth={2.5} />
            </Link>
            <Link to="/auth?role=lender" className="btn btn-ghost">
              Lender sign in <ArrowRight size={15} />
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function Security() {
  return (
    <section id="security" className="scroll-mt-20 bg-paper py-24 text-ink sm:py-32">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-12 lg:gap-10">
          <Reveal className="lg:col-span-5">
            <p className="eyebrow text-ink/40">Privacy, by rule</p>
            <h2 className="display mt-4 text-[clamp(2.4rem,4.4vw,4rem)]">
              A clear view of
              <br />
              <em className="text-moss">who sees your file.</em>
            </h2>
            <p className="mt-6 max-w-md text-[15px] font-medium leading-[1.75] text-ink/55">
              A loan request includes some of the most personal information you own. On Vouch, you choose which documents go on each request. Lenders cannot open a file until they claim the first look or bidding opens. After you accept an offer, only the winning lender keeps access for closing.
            </p>
            <div className="mt-8 inline-flex items-center gap-3 rounded-[6px] border border-ink/10 bg-cream px-4 py-3.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-ink text-lime"><ShieldCheck size={19} /></span>
              <div>
                <p className="text-[12.5px] font-extrabold tracking-[-0.015em]">No credit check to publish</p>
                <p className="mt-0.5 text-[11px] font-semibold text-ink/45">Vouch does not run a credit check when you create a request.</p>
              </div>
            </div>
          </Reveal>

          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
            {TRUST_CARDS.map((card, index) => {
              const Icon = card.icon;
              return (
                <Reveal key={card.title} delay={index * 0.06}>
                  <article className="h-full rounded-[10px] border border-ink/[0.08] bg-cream p-6 transition duration-300 hover:-translate-y-1 hover:shadow-soft sm:p-7">
                    <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-ink text-lime"><Icon size={19} strokeWidth={2.2} /></span>
                    <h3 className="mt-5 text-[17px] font-extrabold tracking-[-0.03em]">{card.title}</h3>
                    <p className="mt-2.5 text-[13px] font-medium leading-[1.7] text-ink/50">{card.copy}</p>
                  </article>
                </Reveal>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function ClosingCta() {
  return (
    <section className="relative isolate overflow-hidden bg-lime text-ink">
      <div className="pointer-events-none absolute -bottom-28 -right-10 select-none font-display text-[28rem] leading-none text-ink/[0.055] sm:text-[36rem]" aria-hidden="true">V</div>
      <div className="relative mx-auto max-w-[1240px] px-5 py-20 sm:px-8 sm:py-24 lg:py-28">
        <Reveal>
          <p className="eyebrow text-ink/50">Your move</p>
          <div className="mt-5 grid gap-10 lg:grid-cols-[1fr_auto] lg:items-end">
            <div>
              <h2 className="display text-[clamp(2.9rem,7.4vw,6.7rem)] leading-[0.92]">
                <span className="block">Post your file.</span>
                <span className="block"><em>Pick your offer.</em></span>
              </h2>
              <p className="mt-7 max-w-xl text-[16px] font-semibold leading-[1.7] text-ink/65">
                Tell lenders how much you need and what it is for. Attach the proof you already have. Compare real offers on one page and accept the one that works for you. Publishing takes about three minutes, and borrowers never pay Vouch.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row lg:flex-col lg:items-stretch">
              <Link to="/auth?mode=signup&role=borrower" className="btn btn-primary btn-lg">
                Start a request <ArrowUpRight size={18} strokeWidth={2.5} />
              </Link>
              <Link to="/auth?mode=signup&role=lender" className="btn btn-lg border border-ink/25 bg-transparent text-ink hover:bg-ink/10">
                Join as a lender <ChevronRight size={17} />
              </Link>
              <p className="text-center text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-ink/45 lg:text-left">Free for borrowers · No credit check to publish</p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="bg-ink pb-8 pt-16 text-cream">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_0.7fr_0.7fr_1.3fr]">
          <div>
            <Logo />
            <p className="mt-5 max-w-xs text-[13px] font-medium leading-[1.75] text-cream/45">
              Vouch is a personal loan marketplace. Borrowers publish one proof file, registered lenders compete with written offers, and the borrower makes the final call.
            </p>
            <p className="mt-6 inline-flex items-center gap-2 rounded-full border border-white/10 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.11em] text-cream/45">
              <BadgeCheck size={12} className="text-lime" /> No lead resale. No paid ranking.
            </p>
          </div>

          <div>
            <p className="eyebrow text-cream/30">Product</p>
            <ul className="mt-4 space-y-3 text-[13px] font-bold text-cream/60">
              <li><a href="#why" className="transition hover:text-cream">Why Vouch</a></li>
              <li><a href="#how-it-works" className="transition hover:text-cream">How it works</a></li>
              <li><a href="#first-look" className="transition hover:text-cream">First-look rules</a></li>
              <li><a href="#security" className="transition hover:text-cream">Security</a></li>
            </ul>
          </div>

          <div>
            <p className="eyebrow text-cream/30">Workspace</p>
            <ul className="mt-4 space-y-3 text-[13px] font-bold text-cream/60">
              <li><Link to="/auth?role=borrower" className="transition hover:text-cream">Borrower sign in</Link></li>
              <li><Link to="/auth?role=lender" className="transition hover:text-cream">Lender sign in</Link></li>
              <li><Link to="/auth?mode=signup&role=borrower" className="transition hover:text-cream">Create a borrower account</Link></li>
              <li><Link to="/auth?mode=signup&role=lender" className="transition hover:text-cream">Register a lender</Link></li>
            </ul>
          </div>

          <div>
            <p className="eyebrow text-cream/30">Get started</p>
            <p className="mt-4 max-w-xs text-[13px] font-medium leading-[1.75] text-cream/45">
              Publish a request in minutes, or register your institution and start reviewing live borrower requests.
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <Link to="/auth?mode=signup&role=borrower" className="btn btn-lime justify-center">Start as a borrower</Link>
              <Link to="/auth?mode=signup&role=lender" className="inline-flex items-center justify-center rounded-full border border-white/15 px-4 py-3 text-[12.5px] font-extrabold text-cream transition hover:border-white/40">Register a lender</Link>
            </div>
          </div>
        </div>

        <div className="mt-14 flex flex-wrap gap-x-5 gap-y-2 border-t border-white/10 pt-6 text-[11px] font-bold text-cream/55">
          <Link to="/legal/terms" className="transition hover:text-cream">Terms of Service</Link>
          <Link to="/legal/privacy" className="transition hover:text-cream">Privacy Policy</Link>
          <Link to="/legal/document-sharing" className="transition hover:text-cream">Document Sharing Consent</Link>
          <Link to="/legal/lender-disclosures" className="transition hover:text-cream">Lender Disclosures</Link>
          <Link to="/legal/complaints" className="transition hover:text-cream">Complaint Handling</Link>
          <Link to="/legal/data-deletion" className="transition hover:text-cream">Data Deletion</Link>
        </div>

        <div className="mt-5 flex flex-col justify-between gap-3 border-t border-white/10 pt-6 text-[10.5px] font-semibold leading-relaxed text-cream/35 sm:flex-row sm:items-center">
          <p>© 2026 Vouch. All rights reserved.</p>
          <p className="max-w-2xl sm:text-right">Vouch is a personal loan marketplace, not a lender. Participating lenders make all credit and funding decisions. Vouch does not provide loans or financial advice.</p>
        </div>
      </div>
    </footer>
  );
}

export default function Landing() {
  return (
    <div className="min-h-screen overflow-x-hidden bg-ink text-cream">
      <Nav />
      <Hero />
      <main>
        <Why />
        <HowItWorks />
        <FirstLook />
        <ForLenders />
        <Security />
        <ClosingCta />
      </main>
      <Footer />
    </div>
  );
}
