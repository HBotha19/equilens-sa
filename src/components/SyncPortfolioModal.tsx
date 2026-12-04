import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Upload,
  Lock,
  Unlock,
  ShieldCheck,
  FileText,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Pencil,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Info,
  UserPlus,
  ClipboardCheck,
} from 'lucide-react';
import { BucketSyncInfo, BucketType, HoldingItem, StatementImport } from '../types/portfolio';
import { INITIAL_HOLDINGS, convertCurrency, formatZar, formatUsd } from '../utils/portfolioMath';
import {
  ParsedStatement,
  StatementCurrency,
  PiiKind,
  instrumentForTicker,
  rowNeedsTicker,
  TICKER_SUGGESTIONS,
  countRedactions,
  parseBrokerStatement,
  comingSoonBrokers,
  BrokerId,
  scrubPii,
  toStatementImport,
} from '../utils/pdfParser';
import { extractPdfText, preloadPdfReader, readFileBytes, PdfPasswordError, PdfReadError, PdfReadReason } from '../utils/pdfText';
import { SAMPLE_STATEMENTS, SampleStatementId } from '../utils/sampleStatements';
import { SAMPLE_CERTIFICATES } from '../utils/sampleCertificates';
import { TaxCertificate, isTaxCertificate, parseTaxCertificate, withPerson, withProvider } from '../utils/taxCertificateParser';
import type { TfsaPerson } from '../utils/tfsaGuard';
import { CertificatePreviewCard } from './CertificatePreviewCard';
import { PrivacyProofBadge } from './PrivacyProofBadge';
import { ParserFeedbackModal } from './ParserFeedbackModal';
import { SegmentedControl } from './SegmentedControl';
import { Sheet } from './Sheet';
import { AccountsCard } from './AccountsCard';
import { logReferralClick } from '../utils/telemetry';
import { isStringList, usePersistentState } from '../utils/persistence';

interface SyncPortfolioModalProps {
  isOpen: boolean;
  onClose: () => void;
  privacyMode: boolean;
  // 'guest' = the sample demo: only the sample statements, never a real one. 'account' = a signed-in account
  mode: 'guest' | 'account';
  accountName?: string;
  preferredBucket?: BucketType | null; // the account whose upload button opened the sheet
  // A signed-in account's three EasyEquities accounts, managed here (Upload / Update / Clear)
  holdings: HoldingItem[];
  syncInfo: Partial<Record<BucketType, BucketSyncInfo>>;
  cashZar: Record<BucketType, number>;
  onClearBucket: (bucket: BucketType) => void;
  onApplyStatement: (statement: StatementImport) => void;
  onSaveCertificate: (certificate: TaxCertificate) => void; // a SARS IT3 certificate goes to the Tax Vault (a family member's TFSA IT3(s), to their ledger)
  people?: TfsaPerson[]; // family members a TFSA certificate can be saved for
  initialMethod?: 'pdf' | 'certificate'; // the Tax Vault's Upload IT3 opens on certificates
  onApplyHoldings: (holdings: HoldingItem[]) => void; // screenshot demo, guest only
  isDemoPortfolio: boolean;
  onResetToDemo: () => void;
  onCreateAccount: () => void;
}

// PDFs from the Files app, iCloud Drive or WhatsApp downloads, or screenshots from Photos
const STATEMENT_ACCEPT = 'application/pdf,.pdf,image/png,image/jpeg,image/webp';

type PdfStage = 'idle' | 'reading' | 'locked' | 'unlocking' | 'parsed' | 'certificate' | 'error';

const REDACTION_LABELS: Record<PiiKind, [string, string]> = {
  idNumber: ['ID number', 'ID numbers'],
  email: ['email', 'emails'],
  phone: ['phone number', 'phone numbers'],
  accountNumber: ['account number', 'account numbers'],
  address: ['address line', 'address lines'],
  name: ['name', 'names'],
};

const describeRedactions = (redactions: Record<PiiKind, number>) =>
  (Object.keys(REDACTION_LABELS) as PiiKind[])
    .filter((kind) => redactions[kind] > 0)
    .map((kind) => `${redactions[kind]} ${REDACTION_LABELS[kind][redactions[kind] === 1 ? 0 : 1]}`)
    .join(', ');

const isPdfFile = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
const isImageFile = (file: File) => /^image\/(png|jpe?g|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);

// What went wrong when a PDF can't be read, in words a phone user can act on
const READ_ERROR_MESSAGES: Record<PdfReadReason, string> = {
  empty: 'This file is empty (0 bytes). Download the statement again from EasyEquities, then choose it from Files.',
  notPdf: "This file isn't a PDF, even though it may be named like one. Open the statement from EasyEquities and save it to Files again.",
  invalid: "This PDF is damaged or incomplete, so it can't be opened. Download it again from EasyEquities.",
  reader:
    "The PDF reader couldn't start in this browser. If you use Brave, turn Shields off for this page; otherwise try Safari or Chrome.",
  unknown: "This PDF couldn't be read on your device.",
};

type TickerRegion = 'US' | 'ZA' | 'Global';

const REGION_OPTIONS: { value: TickerRegion; label: string }[] = [
  { value: 'US', label: 'US' },
  { value: 'ZA', label: 'SA' },
  { value: 'Global', label: 'Other offshore' },
];

/**
 * Inline ticker picker for a statement row: search the JSE ETFs and shares EquiLens knows, or type
 * an exact ticker. A ticker EquiLens doesn't know needs to say what it invests in, because geography
 * comes from the instrument, never the account it sits in.
 */
const TickerPicker: React.FC<{
  statementName: string;
  initialTicker: string;
  initialRegion: TickerRegion | null;
  onSave: (ticker: string, region: TickerRegion | null) => void;
  onCancel: () => void;
}> = ({ statementName, initialTicker, initialRegion, onSave, onCancel }) => {
  const [query, setQuery] = useState(initialTicker);
  const [region, setRegion] = useState<TickerRegion | null>(initialRegion);
  const typed = query.trim().toUpperCase();
  const known = typed ? instrumentForTicker(typed) : null;
  const validFormat = /^[A-Z][A-Z0-9.]{0,9}$/.test(typed);
  const matches = typed
    ? TICKER_SUGGESTIONS.filter(
        (s) => s.ticker !== typed && (s.ticker.startsWith(typed) || s.name.toUpperCase().includes(typed))
      ).slice(0, 5)
    : [];
  const canSave = known !== null || (validFormat && region !== null);

  return (
    <div className="bg-white rounded-xl p-3 space-y-2.5">
      <p className="text-[11px] text-[#8E8E93]">
        Statement name: <span className="text-black font-medium">{statementName}</span>
      </p>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Ticker"
        placeholder="Search a JSE or US ticker or fund name"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        className="w-full bg-[#767680]/10 rounded-xl px-3 py-2 text-[14px] font-semibold text-black placeholder-[#8E8E93] placeholder:font-normal outline-none focus:ring-2 focus:ring-[#007AFF]/40"
      />
      {matches.length > 0 && (
        <div className="flex flex-col divide-y divide-[#C6C6C8]/40">
          {matches.map((m) => (
            <button
              key={m.ticker}
              type="button"
              onClick={() => setQuery(m.ticker)}
              className="text-left py-1.5 text-[12px] cursor-pointer hover:text-[#007AFF]"
            >
              <strong>{m.ticker}</strong> <span className="text-[#8E8E93]">{m.name}</span>
            </button>
          ))}
        </div>
      )}
      {known ? (
        <p className="text-[11px] text-[#248A3D]">
          {known.name} · {known.regionLabel}
        </p>
      ) : typed && validFormat ? (
        <div className="space-y-1.5">
          <p className="text-[11px] text-[#8E8E93]">EquiLens doesn't know {typed}. What does it invest in?</p>
          <SegmentedControl
            size="sm"
            ariaLabel={`What ${typed} invests in`}
            options={REGION_OPTIONS}
            value={region ?? ('' as TickerRegion)}
            onChange={setRegion}
          />
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 rounded-full bg-[#767680]/12 text-black text-[12px] font-semibold cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => onSave(known?.ticker ?? typed, known ? null : region)}
          className="px-3 py-1.5 rounded-full bg-[#007AFF] text-white text-[12px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          Use {known?.ticker ?? (validFormat ? typed : 'ticker')}
        </button>
      </div>
    </div>
  );
};

const signedPercent = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(2)}%`;

export const SyncPortfolioModal: React.FC<SyncPortfolioModalProps> = ({
  isOpen,
  onClose,
  privacyMode,
  mode,
  accountName,
  preferredBucket = null,
  holdings,
  syncInfo,
  cashZar,
  onClearBucket,
  onApplyStatement,
  onSaveCertificate,
  people,
  initialMethod = 'pdf',
  onApplyHoldings,
  isDemoPortfolio,
  onResetToDemo,
  onCreateAccount,
}) => {
  const isGuest = mode === 'guest';
  // Brokers EquiLens can't read yet: a tap counts the request (anonymously) and is remembered here
  const [requestedBrokers, setRequestedBrokers] = usePersistentState<string[]>('brokers.requested', [], isStringList);
  const requestBroker = (id: BrokerId) => {
    if (requestedBrokers.includes(id)) return;
    setRequestedBrokers([...requestedBrokers, id]);
    logReferralClick(`request-${id}`, 'sync-broker-request');
  };
  // The account an Upload / Update button chose: the statement is checked against it
  const [targetBucket, setTargetBucket] = useState<BucketType | null>(preferredBucket);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [activeMethod, setActiveMethod] = useState<'pdf' | 'screenshot' | 'certificate'>(initialMethod);
  const [certificate, setCertificate] = useState<TaxCertificate | null>(null);

  // Method 1: PDF state. The file is read once into these bytes; every unlock attempt gets a copy
  const [rawPdfBytes, setRawPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfErrorDetail, setPdfErrorDetail] = useState<string | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string | null>(null);
  const [pdfStage, setPdfStage] = useState<PdfStage>('idle');
  const [pdfPassword, setPdfPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [statement, setStatement] = useState<ParsedStatement | null>(null);
  const [scrubbedText, setScrubbedText] = useState('');
  const [redactions, setRedactions] = useState<Record<PiiKind, number> | null>(null);
  const [bucketOverride, setBucketOverride] = useState<BucketType | null>(null);
  const [excludedRows, setExcludedRows] = useState<Set<number>>(new Set());
  // Tickers the user picked for rows EquiLens couldn't map (by row index), never a made-up one
  const [tickerOverrides, setTickerOverrides] = useState<Record<number, { ticker: string; region: TickerRegion | null }>>({});
  const [editingRow, setEditingRow] = useState<number | null>(null);

  // Method 2: Screenshot state
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const [screenshotFileName, setScreenshotFileName] = useState<string | null>(null);
  const [isProcessingScreenshot, setIsProcessingScreenshot] = useState(false);
  const [screenshotExtracted, setScreenshotExtracted] = useState<HoldingItem[] | null>(null);

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  // Bring the password field into view and focus it whenever the statement asks for one
  useEffect(() => {
    if (pdfStage !== 'locked') return;
    const input = passwordInputRef.current;
    input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input?.focus({ preventScroll: true });
  }, [pdfStage, passwordError]);

  // Fetch the PDF reader now, so unlocking needs no network (the Airplane Mode privacy check works)
  useEffect(() => {
    if (isOpen && !isGuest) void preloadPdfReader();
  }, [isOpen, isGuest]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  if (!isOpen) return null;

  const resetStatement = () => {
    setStatement(null);
    setCertificate(null);
    setScrubbedText('');
    setRedactions(null);
    setBucketOverride(null);
    setExcludedRows(new Set());
    setTickerOverrides({});
    setEditingRow(null);
    setPdfError(null);
    setPdfErrorDetail(null);
    setPasswordError(null);
  };

  const showReadError = (message: string, detail: string | null) => {
    setPdfError(message);
    setPdfErrorDetail(detail);
    setPdfStage('error');
  };

  // Everything below runs on the device: scrub personal details first, then parse
  const readStatementText = (rawText: string) => {
    const scrub = scrubPii(rawText);
    setScrubbedText(scrub.text);
    setRedactions(scrub.redactions);
    // A SARS tax certificate (IT3(b), IT3(c), IT3(s)) is not a statement: read it for the Tax Vault, never as holdings
    if (isTaxCertificate(scrub.text)) {
      const cert = parseTaxCertificate(scrub.text);
      setStatement(null);
      if (cert) {
        setCertificate(cert);
        setPdfStage('certificate');
      } else {
        setCertificate(null);
        showReadError(
          "This is a SARS tax certificate, but its tax year couldn't be read. Tell us below (Something look off?) and we'll add this layout.",
          null
        );
      }
      return;
    }
    setCertificate(null);
    setStatement(parseBrokerStatement(scrub.text, 'easyequities'));
    setPdfStage('parsed');
  };

  // `bytes` stays untouched: extractPdfText hands pdf.js a fresh copy on every attempt
  const unlockAndRead = async (bytes: Uint8Array, password?: string) => {
    setPdfStage(password ? 'unlocking' : 'reading');
    setPdfError(null);
    setPdfErrorDetail(null);
    try {
      const { text } = await extractPdfText(bytes, password);
      setPdfPassword('');
      setPasswordError(null);
      if (!text.trim()) {
        showReadError('This PDF has no readable text (it may be a scanned image). Try the Screenshot option instead.', null);
        return;
      }
      readStatementText(text);
    } catch (error) {
      if (error instanceof PdfPasswordError) {
        // Only a wrong password says so; a missing one just asks
        setPasswordError(error.reason === 'INCORRECT_PASSWORD' && password ? 'Incorrect password — please try again.' : null);
        setPdfStage('locked');
        return;
      }
      console.error('Could not read PDF statement', error);
      if (error instanceof PdfReadError) showReadError(READ_ERROR_MESSAGES[error.reason], error.detail);
      else showReadError(READ_ERROR_MESSAGES.unknown, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    }
  };

  const handleStatementFile = async (file: File) => {
    if (!isPdfFile(file) && isImageFile(file)) {
      if (isGuest) {
        setActiveMethod('screenshot');
        handleScreenshotFile(file);
      } else {
        resetStatement();
        setPdfFileName(file.name);
        showReadError('Choose your PDF statement. Screenshots only work in the sample demo for now.', null);
      }
      return;
    }
    resetStatement();
    setRawPdfBytes(null);
    setPdfFileName(file.name);
    if (!isPdfFile(file)) {
      showReadError(isGuest ? 'Choose a PDF statement, or a PNG, JPG or WebP screenshot.' : 'Choose your EasyEquities PDF statement.', null);
      return;
    }
    setPdfStage('reading');
    let bytes: Uint8Array;
    try {
      bytes = await readFileBytes(file); // read once, kept for every password attempt
    } catch (error) {
      showReadError("The file couldn't be opened on this device. Save it to Files and choose it again.", String(error));
      return;
    }
    setRawPdfBytes(bytes);
    await unlockAndRead(bytes);
  };

  const handleLoadSampleCertificate = (sample: (typeof SAMPLE_CERTIFICATES)[number]) => {
    resetStatement();
    setRawPdfBytes(null);
    setPdfFileName(sample.fileName);
    readStatementText(sample.text);
  };

  const handleLoadSample = (id: SampleStatementId) => {
    resetStatement();
    setRawPdfBytes(null);
    setPdfFileName(SAMPLE_STATEMENTS[id].fileName);
    readStatementText(SAMPLE_STATEMENTS[id].text);
  };

  const submitPassword = () => {
    // iOS keyboards can add a trailing space or capitalise the first letter; trim the space here
    const password = pdfPassword.trim();
    if (password && rawPdfBytes) void unlockAndRead(rawPdfBytes, password);
  };

  // The account decides the display currency; every amount converts from the currency it was printed in
  const effectiveBucket = bucketOverride ?? statement?.bucket ?? 'ZAR';
  const effectiveStatement: ParsedStatement | null = statement
    ? {
        ...statement,
        bucket: effectiveBucket,
        holdings: statement.holdings.map((row, index) => {
          const picked = tickerOverrides[index];
          if (!picked) return row;
          const known = instrumentForTicker(picked.ticker);
          return {
            ...row,
            ticker: known?.ticker ?? picked.ticker,
            region: known ? undefined : picked.region ?? undefined,
            confident: true,
          };
        }),
      }
    : null;
  const viewCurrency: StatementCurrency = effectiveBucket === 'USD' ? 'USD' : 'ZAR';
  const formatIn = (amount: number, currency: StatementCurrency) =>
    currency === 'USD' ? formatUsd(amount, privacyMode) : formatZar(amount, privacyMode);
  const money = (amount: number, from: StatementCurrency) => formatIn(convertCurrency(amount, from, viewCurrency), viewCurrency);
  const signedMoney = (amount: number, from: StatementCurrency) => `${amount < 0 ? '−' : '+'}${money(Math.abs(amount), from)}`;
  // USD view: the Rand equivalent underneath; Rand view of a dollar row: the original dollars underneath
  const secondaryMoney = (amount: number, from: StatementCurrency) =>
    viewCurrency === 'USD'
      ? formatZar(convertCurrency(amount, from, 'ZAR'), privacyMode)
      : from === 'USD'
        ? formatUsd(amount, privacyMode)
        : null;
  const statementCurrency = effectiveStatement?.currency ?? 'ZAR';
  const summaryFigures = effectiveStatement
    ? ([
        ['Opening Value', effectiveStatement.summary.openingValue],
        ['Contributions', effectiveStatement.summary.contributions],
        ['Withdrawals', effectiveStatement.summary.withdrawals],
        ['Closing Value', effectiveStatement.summary.closingValue],
      ] as [string, number | null][]).filter((entry): entry is [string, number] => entry[1] !== null)
    : [];
  const noticeFigures = summaryFigures
    .filter(([label]) => label === 'Opening Value' || label === 'Contributions')
    .map(([label, value]) => `${label}: ${formatIn(value, statementCurrency)}`)
    .join(', ');
  const accountSummaryNotice = `This PDF is an Account Summary statement${noticeFigures ? ` (${noticeFigures})` : ''} and doesn't list individual stocks. Download your 'Account Valuation / Holdings' PDF or upload a screenshot of your holdings list.`;
  const includedRows = effectiveStatement ? effectiveStatement.holdings.filter((_, i) => !excludedRows.has(i)) : [];
  const unresolvedRows = includedRows.filter(rowNeedsTicker).length;
  const needsCheck = effectiveStatement
    ? effectiveStatement.holdings.length === 0 || unresolvedRows > 0 || effectiveStatement.totalMatches === false
      || includedRows.some((h) => !h.confident)
    : false;

  const toggleRow = (index: number) =>
    setExcludedRows((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const handleApplyStatement = () => {
    if (!effectiveStatement || includedRows.length === 0 || unresolvedRows > 0) return;
    onApplyStatement(toStatementImport({ ...effectiveStatement, holdings: includedRows }, pdfFileName));
    onClose();
  };

  // Page 2, 3, 5 and 6 figures of a monthly statement, in the statement's own currency
  const verified = effectiveStatement?.layout === 'monthlyStatement' ? effectiveStatement : null;
  const inStatementCurrency = (amount: number) => formatIn(amount, statementCurrency);
  const signedInStatementCurrency = (amount: number) => `${amount < 0 ? '−' : ''}${formatIn(Math.abs(amount), statementCurrency)}`;
  const verifiedTiles: { label: string; value: string; sub?: string; tone?: 'gain' | 'loss' }[] = verified
    ? [
        {
          label: 'Holdings',
          value: `${verified.holdings.length} ${verified.holdings.every((h) => !/\b(?:ETF|fund|feeder)\b/i.test(h.name)) ? 'stocks' : 'holdings'} — ${inStatementCurrency(verified.equitiesTotal ?? verified.holdingsTotal)}`,
          sub: verified.costTotal !== null ? `Cost ${inStatementCurrency(verified.costTotal)}` : undefined,
        },
        { label: 'Available Cash', value: verified.availableCash !== null ? inStatementCurrency(verified.availableCash) : 'Not shown' },
        {
          label: 'Net Invested',
          value: verified.cumulative?.netInvested != null ? inStatementCurrency(verified.cumulative.netInvested) : 'Not shown',
          sub: verified.cumulative?.contributionsIn != null ? `${inStatementCurrency(verified.cumulative.contributionsIn)} in` : undefined,
        },
        {
          label: 'Since-Inception Return',
          value: verified.performance?.sinceInception != null ? signedPercent(verified.performance.sinceInception) : 'Not shown',
          tone: verified.performance?.sinceInception != null ? (verified.performance.sinceInception < 0 ? 'loss' : 'gain') : undefined,
          sub: verified.performance?.annualised != null ? `${signedPercent(verified.performance.annualised)} annualised` : undefined,
        },
        {
          label: 'Realised CGT P/L',
          value: verified.movement?.realisedTaxYear != null ? signedInStatementCurrency(verified.movement.realisedTaxYear) : 'Not shown',
          tone: verified.movement?.realisedTaxYear ? (verified.movement.realisedTaxYear < 0 ? 'loss' : 'gain') : undefined,
          sub: verified.movement ? `Tax year to ${Number(verified.movement.taxYearEnd.slice(8))} Feb ${verified.movement.taxYearEnd.slice(0, 4)}` : undefined,
        },
        {
          label: 'Period Net Dividends',
          value: verified.dividends ? inStatementCurrency(verified.dividends.net) : 'Not shown',
          sub: verified.dividends && verified.dividends.withholding > 0
            ? `${inStatementCurrency(verified.dividends.gross)} less ${inStatementCurrency(verified.dividends.withholding)} tax`
            : undefined,
        },
      ]
    : [];
  const closingValue = verified?.cumulative?.closingValue ?? verified?.summary.closingValue ?? null;
  const matchesClosingValue = verified && verified.statementTotal !== null && closingValue !== null
    ? Math.abs(verified.statementTotal - closingValue) <= 1
    : null;
  const bucketMismatch = targetBucket && statement && statement.bucket !== targetBucket && bucketOverride === null;

  // Screenshot extraction (unchanged demo flow)
  const handleScreenshotFile = (file: File) => {
    if (isPdfFile(file)) {
      setActiveMethod('pdf');
      void handleStatementFile(file);
      return;
    }
    setScreenshotFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setScreenshotPreview(reader.result as string);
      setIsProcessingScreenshot(true);
      setTimeout(() => {
        setIsProcessingScreenshot(false);
        setScreenshotExtracted(INITIAL_HOLDINGS);
      }, 700);
    };
    reader.readAsDataURL(file);
  };

  const pickFile = (handler: (file: File) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // lets the same file be picked again
    if (file) handler(file);
  };

  const dropFile = (handler: (file: File) => void) => ({
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files?.[0];
      if (file) handler(file);
    },
  });

  // Pre-load demo screenshot
  const handleLoadDemoScreenshot = (name: string) => {
    setScreenshotFileName(name);
    setScreenshotPreview(
      'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150" viewBox="0 300 150"><rect width="300" height="150" fill="%230F172A"/><text x="20" y="40" fill="%23FFFFFF" font-family="sans-serif" font-weight="bold" font-size="14">EasyEquities Account Allocation</text><text x="20" y="70" fill="%2310B981" font-family="sans-serif" font-size="12">TFSA: 54.99% (R101,445.10)</text><text x="20" y="95" fill="%23E11D48" font-family="sans-serif" font-size="12">ZAR: 26.51% (R48,905.84)</text><text x="20" y="120" fill="%2300B4F0" font-family="sans-serif" font-size="12">USD: 18.50% ($2,133.41)</text></svg>'
    );
    setIsProcessingScreenshot(true);
    setTimeout(() => {
      setIsProcessingScreenshot(false);
      setScreenshotExtracted(INITIAL_HOLDINGS);
    }, 500);
  };

  const handleApply = (items: HoldingItem[]) => {
    onApplyHoldings(items);
    onClose();
  };

  const busy = pdfStage === 'reading' || pdfStage === 'unlocking';

  const handleResetToDemo = () => {
    onResetToDemo();
    setConfirmingReset(false);
    onClose();
  };

  return (
    <Sheet
      ariaLabel="Portfolio sync"
      onClose={onClose}
      tall
      closeOnEscape={!feedbackOpen}
      title={
        <span className="flex items-center gap-2">
          Portfolio Sync
          <span className="text-[10px] font-semibold bg-[#34C759]/10 text-[#248A3D] px-2 py-0.5 rounded-full">On-device</span>
        </span>
      }
      subtitle={
        isGuest
          ? 'Sample demo: try the reader with the sample statements'
          : targetBucket
            ? `Upload your ${targetBucket} statement to sync that account`
            : 'Read holdings, cost basis and cash from your EasyEquities statements'
      }
      header={
        // Monthly statements and IT3 tax certificates; the screenshot reader is a demo, so only the demo has it
        <div className="px-5 py-3 bg-white">
          <SegmentedControl
            ariaLabel="What to upload"
            options={
              isGuest
                ? [
                    { value: 'pdf', label: <span className="inline-flex items-center justify-center gap-1"><FileText className="w-3.5 h-3.5" /> Statement</span> },
                    { value: 'screenshot', label: <span className="inline-flex items-center justify-center gap-1"><ImageIcon className="w-3.5 h-3.5" /> Screenshot</span> },
                    { value: 'certificate', label: <span className="inline-flex items-center justify-center gap-1"><FileText className="w-3.5 h-3.5" /> IT3</span> },
                  ]
                : [
                    { value: 'pdf', label: 'Monthly Statement' },
                    { value: 'certificate', label: 'Tax Certificate (IT3)' },
                  ]
            }
            value={activeMethod}
            onChange={(method) => {
              setActiveMethod(method);
              if (pdfStage !== 'reading' && pdfStage !== 'unlocking') {
                resetStatement();
                setPdfStage('idle');
                setPdfFileName(null);
              }
            }}
          />
        </div>
      }
      footer={
        <div className="px-5 py-3 border-t border-black/[0.06] bg-[#F2F2F7] text-[12px]">
          {!isGuest ? (
            <p className="text-[#8E8E93] leading-snug flex items-start gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#34C759] shrink-0" />
              <span>
                Saved to {accountName ? `${accountName}'s` : 'your'} account. Applying a statement replaces that account's
                holdings and cash; your other accounts stay as they are.
              </span>
            </p>
          ) : confirmingReset ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-black font-medium">Undo the sample changes and restore the demo?</span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className="px-3 py-1.5 rounded-full bg-[#767680]/12 text-black font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleResetToDemo}
                  className="px-3 py-1.5 rounded-full bg-[#FF3B30] text-white font-semibold cursor-pointer"
                >
                  Reset
                </button>
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#8E8E93] leading-snug">
                {isDemoPortfolio
                  ? 'Showing the sample demo portfolio.'
                  : 'Sample changes last until you reload; the demo is never saved.'}
              </span>
              <button
                type="button"
                onClick={() => setConfirmingReset(true)}
                disabled={isDemoPortfolio}
                className="shrink-0 px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Reset to Demo Portfolio
              </button>
            </div>
          )}
        </div>
      }
      bodyClassName="bg-white"
    >
      <div className="p-5 space-y-5 text-xs">
          {activeMethod !== 'screenshot' ? (
            /* Method 1: a PDF, a monthly statement or an IT3 tax certificate (detected either way) */
            <div className="space-y-4">
              {/* The demo never mixes in a real statement: real uploads need an account */}
              {isGuest && (
                <div className="bg-[#007AFF]/10 rounded-2xl p-4 space-y-3">
                  <p className="flex items-start gap-2 text-[13px] text-black leading-snug">
                    <UserPlus className="w-4 h-4 text-[#007AFF] shrink-0 mt-px" />
                    <span>
                      You're viewing the sample demo. Create your account to upload your own statements; it starts empty,
                      so your holdings are never mixed with the demo's.
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={onCreateAccount}
                    className="w-full py-2.5 rounded-full bg-[#007AFF] text-white font-semibold text-[13px] cursor-pointer active:scale-[0.98]"
                  >
                    Create Your Account
                  </button>
                </div>
              )}

              {/* The account's three EasyEquities accounts: each one's status, with Upload / Update / Clear */}
              {!isGuest && activeMethod === 'pdf' && (pdfStage === 'idle' || pdfStage === 'error') && (
                <AccountsCard
                  holdings={holdings}
                  syncInfo={syncInfo}
                  cashZar={cashZar}
                  privacyMode={privacyMode}
                  onUploadBucket={(bucket) => {
                    setTargetBucket(bucket);
                    pdfInputRef.current?.click(); // straight to Files, inside the tap
                  }}
                  onClearBucket={onClearBucket}
                />
              )}

              {/* PDF picker: Files app, iCloud Drive, WhatsApp downloads, email attachments */}
              <div
                hidden={isGuest}
                role="button"
                tabIndex={0}
                aria-label="Choose an EasyEquities PDF statement"
                onClick={() => !busy && pdfInputRef.current?.click()}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !busy) {
                    e.preventDefault();
                    pdfInputRef.current?.click();
                  }
                }}
                {...dropFile((file) => void handleStatementFile(file))}
                className="rounded-2xl p-5 text-center bg-[#F2F2F7] hover:bg-[#767680]/12 transition-colors cursor-pointer"
              >
                <input
                  type="file"
                  ref={pdfInputRef}
                  onChange={pickFile((file) => void handleStatementFile(file))}
                  accept={STATEMENT_ACCEPT}
                  className="hidden"
                />
                <div className="w-10 h-10 rounded-full bg-white shadow-xs mx-auto flex items-center justify-center text-[#007AFF]">
                  {busy ? (
                    <div className="w-4 h-4 border-2 border-[#007AFF] border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Upload className="w-5 h-5" />
                  )}
                </div>
                <div className="font-semibold text-[13px] text-black mt-2 break-all">
                  {busy
                    ? 'Reading on your device…'
                    : pdfFileName ?? (activeMethod === 'certificate' ? 'Choose your EasyEquities IT3 tax certificate' : 'Choose your EasyEquities PDF statement')}
                </div>
                <p className="text-[11px] text-[#8E8E93] mt-0.5">
                  {activeMethod === 'certificate'
                    ? 'IT3(b), IT3(c) or IT3(s) PDF from EasyEquities; a password-protected file is fine'
                    : 'USD, ZAR or TFSA statement from Files, iCloud Drive, WhatsApp or email, or a screenshot'}
                </p>
              </div>

              <p className="flex items-start gap-2 text-[11px] text-[#8E8E93] leading-snug" hidden={isGuest}>
                <ShieldCheck className="w-4 h-4 text-[#34C759] shrink-0" />
                <span>
                  Unlocked and read on your device. Your PDF and its password never leave it, and your ID number,
                  address, email and account number are stripped before anything is shown.
                </span>
              </p>
              {!isGuest && (pdfStage === 'idle' || pdfStage === 'error' || pdfStage === 'locked') && <PrivacyProofBadge />}

              {/* Other brokers: not readable yet. A tap tells us which to build next */}
              {(pdfStage === 'idle' || pdfStage === 'error') && (
              <div className="space-y-1.5" aria-label="Other brokers">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                  EasyEquities statements today · other brokers
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {comingSoonBrokers().map((broker) => {
                    const requested = requestedBrokers.includes(broker.id);
                    return (
                      <button
                        key={broker.id}
                        type="button"
                        onClick={() => requestBroker(broker.id)}
                        disabled={requested}
                        aria-label={requested ? `${broker.name}: priority requested` : `${broker.name}: coming soon, request priority`}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-full cursor-pointer disabled:cursor-default ${
                          requested ? 'bg-[#34C759]/12 text-[#248A3D]' : 'bg-[#767680]/12 text-black active:scale-95'
                        }`}
                      >
                        {broker.name} · {requested ? 'Requested ✓' : 'Coming Soon — Request Priority'}
                      </button>
                    );
                  })}
                </div>
              </div>
              )}

              {/* Password prompt, only when the statement is encrypted */}
              {(pdfStage === 'locked' || pdfStage === 'unlocking') && (
                <div className="bg-[#FF9500]/10 rounded-2xl p-4 space-y-3">
                  <div className="flex items-start gap-2">
                    <Lock className="w-4 h-4 text-[#C93400] shrink-0 mt-px" />
                    <label htmlFor="pdf-password" className="text-[13px] font-semibold text-black leading-snug">
                      This statement is encrypted. Enter your EasyEquities PDF password to unlock locally on your device
                    </label>
                  </div>
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitPassword();
                    }}
                  >
                    <div className="flex items-center bg-white rounded-xl px-3.5 focus-within:ring-2 focus-within:ring-[#007AFF]/40">
                      <input
                        id="pdf-password"
                        ref={passwordInputRef}
                        type={showPassword ? 'text' : 'password'}
                        value={pdfPassword}
                        onChange={(e) => {
                          setPdfPassword(e.target.value);
                          setPasswordError(null);
                        }}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="go"
                        aria-invalid={passwordError ? true : undefined}
                        aria-describedby={passwordError ? 'pdf-password-error' : undefined}
                        placeholder="PDF password"
                        className="flex-1 min-w-0 bg-transparent py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="text-[#8E8E93] hover:text-black cursor-pointer p-1"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {passwordError && (
                      <p id="pdf-password-error" className="text-[11px] text-[#D70015] flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        {passwordError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={!pdfPassword.trim() || pdfStage === 'unlocking'}
                      className="w-full py-2.5 bg-[#007AFF] text-white font-semibold rounded-xl text-[13px] flex items-center justify-center gap-2 transition-transform cursor-pointer active:scale-[0.98] disabled:opacity-40 disabled:cursor-default"
                    >
                      {pdfStage === 'unlocking' ? (
                        <>
                          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          <span>Unlocking on your device…</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Unlock & Read Locally</span>
                        </>
                      )}
                    </button>
                  </form>
                </div>
              )}

              {pdfStage === 'error' && pdfError && (
                <div className="bg-[#FF3B30]/10 text-[#D70015] rounded-xl p-3 text-[11px] space-y-1" role="alert">
                  <p className="flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
                    {pdfError}
                  </p>
                  {pdfErrorDetail && (
                    <p className="pl-5 text-[10px] text-black/50 break-words">Details: {pdfErrorDetail}</p>
                  )}
                </div>
              )}

              {/* A SARS tax certificate: what it says, and one tap to the Tax Vault */}
              {pdfStage === 'certificate' && certificate && (
                <CertificatePreviewCard
                  certificate={certificate}
                  scrubbedText={scrubbedText}
                  privacyMode={privacyMode}
                  isGuest={isGuest}
                  people={people}
                  onSave={(provider, personId) => {
                    const withIssuer = provider ? withProvider(certificate, provider) : certificate;
                    onSaveCertificate(personId ? withPerson(withIssuer, personId) : withIssuer);
                    onClose();
                  }}
                />
              )}

              {/* Account Summary statements list no positions, so there is nothing to import */}
              {pdfStage === 'parsed' && effectiveStatement?.kind === 'accountSummary' && (
                <div className="space-y-3">
                  <div className="bg-[#007AFF]/10 rounded-2xl p-4 space-y-3" role="status">
                    <p className="flex items-start gap-2 text-[13px] text-black leading-snug">
                      <Info className="w-4 h-4 text-[#007AFF] shrink-0 mt-px" />
                      <span>{accountSummaryNotice}</span>
                    </p>
                    <dl className="bg-white rounded-xl divide-y divide-[#C6C6C8]/40 px-3 text-[12px]">
                      {summaryFigures.map(([label, value]) => (
                        <div key={label} className="flex justify-between gap-3 py-2">
                          <dt className="text-[#8E8E93]">{label}</dt>
                          <dd className="font-semibold tabular-nums">{formatIn(value, statementCurrency)}</dd>
                        </div>
                      ))}
                      {effectiveStatement.availableCash !== null && (
                        <div className="flex justify-between gap-3 py-2">
                          <dt className="text-[#8E8E93]">Available cash</dt>
                          <dd className="font-semibold tabular-nums">{formatIn(effectiveStatement.availableCash, statementCurrency)}</dd>
                        </div>
                      )}
                    </dl>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => pdfInputRef.current?.click()}
                        className="py-2 rounded-xl bg-[#007AFF] text-white font-semibold text-[12px] cursor-pointer active:scale-[0.98]"
                      >
                        Choose Holdings PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveMethod('screenshot')}
                        className="py-2 rounded-xl bg-white text-[#007AFF] font-semibold text-[12px] cursor-pointer active:scale-[0.98]"
                      >
                        Upload a Screenshot
                      </button>
                    </div>
                  </div>
                  {redactions && countRedactions(redactions) > 0 && (
                    <p className="flex items-start gap-1.5 text-[11px] text-[#248A3D] bg-[#34C759]/10 rounded-xl px-3 py-2">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-px" />
                      Removed on your device: {describeRedactions(redactions)}.
                    </p>
                  )}
                  <details className="text-[11px] text-[#8E8E93]">
                    <summary className="cursor-pointer select-none">View the scrubbed text</summary>
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words bg-[#F2F2F7] rounded-xl p-3 text-[10px] leading-snug text-black">
                      {privacyMode ? 'Hidden while Privacy Mode is on.' : scrubbedText}
                    </pre>
                  </details>
                </div>
              )}

              {/* Verified Extracted Holdings */}
              {pdfStage === 'parsed' && effectiveStatement && effectiveStatement.kind !== 'accountSummary' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[13px] text-black">
                      <CheckCircle2 className="w-4 h-4 text-[#34C759]" />
                      Verified Extracted Holdings ({effectiveStatement.holdings.length})
                    </div>
                    <span className="text-[13px] font-semibold tabular-nums">{money(effectiveStatement.holdingsTotal, statementCurrency)}</span>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-[#8E8E93]">Account (detected from the statement)</span>
                    <SegmentedControl
                      size="sm"
                      ariaLabel="Statement account"
                      className="w-[150px]"
                      options={[
                        { value: 'TFSA', label: 'TFSA' },
                        { value: 'ZAR', label: 'ZAR' },
                        { value: 'USD', label: 'USD' },
                      ]}
                      value={effectiveBucket}
                      onChange={(bucket) => setBucketOverride(bucket as BucketType)}
                    />
                  </div>
                  {bucketMismatch && (
                    <p className="flex items-start gap-1.5 text-[11px] text-[#C93400] bg-[#FF9500]/10 rounded-xl px-3 py-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                      You chose {targetBucket}, but this looks like your {statement!.bucket} statement. Check the account above.
                    </p>
                  )}

                  {redactions && countRedactions(redactions) > 0 && (
                    <p className="flex items-start gap-1.5 text-[11px] text-[#248A3D] bg-[#34C759]/10 rounded-xl px-3 py-2">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-px" />
                      Removed on your device: {describeRedactions(redactions)}.
                    </p>
                  )}

                  {/* Verified Statement Summary: the monthly statement's own totals, pages 2 to 6 */}
                  {verified && (
                    <section className="bg-[#1C1C1E] text-white rounded-[22px] p-4 space-y-3" aria-label="Verified statement summary">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[13px] font-semibold">
                          <ClipboardCheck className="w-4 h-4 text-[#34C759]" />
                          Verified Statement Summary
                        </span>
                        <span className="text-[10px] font-semibold text-white/60">
                          {verified.currency}
                          {verified.statementDate &&
                            ` · ${new Date(`${verified.statementDate}T00:00:00`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })}`}
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-2">
                        {verifiedTiles.map((tile) => (
                          <div key={tile.label} className="bg-white/[0.08] rounded-xl px-3 py-2 min-w-0">
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-white/50">{tile.label}</dt>
                            <dd
                              className={`text-[13px] font-semibold tabular-nums leading-snug ${
                                tile.tone === 'loss' ? 'text-[#FF6961]' : tile.tone === 'gain' ? 'text-[#30D158]' : 'text-white'
                              }`}
                            >
                              {tile.value}
                            </dd>
                            {tile.sub && <dd className="text-[10px] text-white/50 tabular-nums truncate">{tile.sub}</dd>}
                          </div>
                        ))}
                      </dl>
                      {verified.statementTotal !== null && (
                        <p className="text-[11px] text-white/70 tabular-nums">
                          Account total {inStatementCurrency(verified.statementTotal)} = holdings{' '}
                          {inStatementCurrency(verified.equitiesTotal ?? verified.holdingsTotal)} + cash{' '}
                          {inStatementCurrency(verified.availableCash ?? 0)}
                          {matchesClosingValue === true && <span className="text-[#30D158]"> · matches the closing value ✓</span>}
                          {matchesClosingValue === false && closingValue !== null && (
                            <span className="text-[#FF9F0A]"> · statement closing value {inStatementCurrency(closingValue)}</span>
                          )}
                        </p>
                      )}
                    </section>
                  )}

                  {effectiveStatement.holdings.length > 0 ? (
                    <ul className="bg-[#F2F2F7] rounded-2xl divide-y divide-[#C6C6C8]/50 px-3" aria-label="Extracted holdings">
                      {effectiveStatement.holdings.map((row, index) => {
                        const included = !excludedRows.has(index);
                        return (
                          <li key={`${row.name}-${index}`} className="py-2.5 space-y-2">
                            <div className={`flex items-center gap-2.5 ${included ? '' : 'opacity-40'}`}>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={included}
                                aria-label={`Include ${row.ticker ?? row.name}`}
                                onClick={() => toggleRow(index)}
                                className={`w-5 h-5 rounded-full shrink-0 flex items-center justify-center cursor-pointer ${
                                  included ? 'bg-[#007AFF] text-white' : 'border-[1.5px] border-[#C7C7CC]'
                                }`}
                              >
                                {included && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                              </button>
                              <span className="flex-1 min-w-0">
                                <span className="flex items-center gap-1.5">
                                  {/* The ticker badge opens the picker; an unmapped row says so instead of guessing */}
                                  <button
                                    type="button"
                                    onClick={() => setEditingRow(editingRow === index ? null : index)}
                                    aria-label={row.ticker ? `Change ticker ${row.ticker}` : `Choose a ticker for ${row.name}`}
                                    className={
                                      rowNeedsTicker(row)
                                        ? 'inline-flex items-center gap-1 text-[10px] font-semibold text-[#C93400] bg-[#FF9500]/15 px-1.5 py-0.5 rounded-full cursor-pointer'
                                        : 'inline-flex items-center gap-1 text-[14px] font-semibold text-black cursor-pointer hover:text-[#007AFF]'
                                    }
                                  >
                                    {rowNeedsTicker(row) ? (row.ticker ? `${row.ticker}: choose exposure` : 'Choose ticker') : row.ticker}
                                    <Pencil className={rowNeedsTicker(row) ? 'w-2.5 h-2.5' : 'w-3 h-3 text-[#C7C7CC]'} />
                                  </button>
                                  {!row.confident && row.ticker && (
                                    <AlertTriangle className="w-3 h-3 text-[#FF9500]" aria-label="Check this row" />
                                  )}
                                </span>
                                <span className="block text-[11px] text-[#8E8E93] truncate">
                                  {row.name}
                                  {row.quantity !== null && ` · ${Number(row.quantity.toFixed(4))} units`}
                                </span>
                              </span>
                              <span className="text-right shrink-0">
                                <span className="block text-[13px] font-semibold tabular-nums text-black">
                                  {money(row.marketValue, row.sourceCurrency)}
                                </span>
                                {secondaryMoney(row.marketValue, row.sourceCurrency) && (
                                  <span className="block text-[11px] tabular-nums text-[#8E8E93]">
                                    {secondaryMoney(row.marketValue, row.sourceCurrency)}
                                  </span>
                                )}
                                {row.pnl !== null && (
                                  <span className={`block text-[11px] tabular-nums ${row.pnl < 0 ? 'text-[#D70015]' : 'text-[#248A3D]'}`}>
                                    {signedMoney(row.pnl, row.sourceCurrency)}
                                    {row.pnlPercent !== null && ` (${row.pnlPercent.toFixed(1)}%)`}
                                  </span>
                                )}
                              </span>
                            </div>
                            {editingRow === index && (
                              <TickerPicker
                                statementName={statement?.holdings[index]?.name ?? row.name}
                                initialTicker={tickerOverrides[index]?.ticker ?? ''}
                                initialRegion={tickerOverrides[index]?.region ?? null}
                                onSave={(ticker, region) => {
                                  setTickerOverrides((prev) => ({ ...prev, [index]: { ticker, region } }));
                                  setExcludedRows((prev) => {
                                    const next = new Set(prev);
                                    next.delete(index);
                                    return next;
                                  });
                                  setEditingRow(null);
                                }}
                                onCancel={() => setEditingRow(null)}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="bg-[#F2F2F7] rounded-2xl p-4 text-[12px] text-[#8E8E93]">
                      No holdings could be read from this statement on the device.
                    </p>
                  )}

                  <div className={`grid grid-cols-2 gap-2 text-[11px] ${verified ? 'hidden' : ''}`}>
                    <div className="bg-[#F2F2F7] rounded-xl px-3 py-2">
                      <span className="block text-[#8E8E93]">Available cash</span>
                      <strong className="text-[13px] tabular-nums">
                        {effectiveStatement.availableCash !== null ? money(effectiveStatement.availableCash, statementCurrency) : 'Not shown'}
                      </strong>
                    </div>
                    <div className="bg-[#F2F2F7] rounded-xl px-3 py-2">
                      <span className="block text-[#8E8E93]">Statement total</span>
                      <strong className="text-[13px] tabular-nums">
                        {effectiveStatement.statementTotal !== null ? money(effectiveStatement.statementTotal, statementCurrency) : 'Not shown'}
                      </strong>
                      {effectiveStatement.totalMatches !== null && (
                        <span className={`block ${effectiveStatement.totalMatches ? 'text-[#248A3D]' : 'text-[#C93400]'}`}>
                          {effectiveStatement.totalMatches ? 'Rows add up ✓' : 'Rows don’t add up'}
                        </span>
                      )}
                    </div>
                  </div>

                  {needsCheck && (
                    <div className="bg-[#FF9500]/10 rounded-2xl p-3.5">
                      <p className="flex items-start gap-1.5 text-[12px] text-black">
                        <AlertTriangle className="w-4 h-4 text-[#FF9500] shrink-0" />
                        <span>
                          {effectiveStatement.holdings.length === 0
                            ? 'The on-device reader found no holdings in this statement.'
                            : unresolvedRows > 0
                              ? `${unresolvedRows} ${unresolvedRows === 1 ? 'holding needs' : 'holdings need'} a ticker. Tap the orange badge to choose the exact JSE or US ticker, or untick ${unresolvedRows === 1 ? 'it' : 'them'}.`
                              : "Some rows need a check. Untick anything that isn't a holding."}
                        </span>
                      </p>
                    </div>
                  )}

                  <details className="text-[11px] text-[#8E8E93]">
                    <summary className="cursor-pointer select-none">View the scrubbed text</summary>
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words bg-[#F2F2F7] rounded-xl p-3 text-[10px] leading-snug text-black">
                      {privacyMode ? 'Hidden while Privacy Mode is on.' : scrubbedText}
                    </pre>
                  </details>

                  <button
                    type="button"
                    onClick={handleApplyStatement}
                    disabled={includedRows.length === 0 || unresolvedRows > 0}
                    className="w-full py-2.5 bg-[#007AFF] text-white font-semibold rounded-xl text-[13px] flex items-center justify-center gap-1.5 transition-transform cursor-pointer active:scale-[0.98] disabled:opacity-40 disabled:cursor-default"
                  >
                    <span>Apply to Portfolio</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <p className="text-[11px] text-[#8E8E93] text-center">
                    Replaces your {effectiveBucket} holdings with these {includedRows.length}; your other accounts stay as they are.
                  </p>
                </div>
              )}

              {/* Sample statements run through the same on-device reader; demo only, so an account never gets fake data */}
              <div className="space-y-1.5" hidden={!isGuest || activeMethod !== 'certificate'}>
                <span className="text-[11px] font-semibold text-[#8E8E93]">No certificate handy? Try a sample IT3:</span>
                <div className="grid grid-cols-2 gap-2">
                  {SAMPLE_CERTIFICATES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => handleLoadSampleCertificate(sample)}
                      className="py-2 px-2.5 rounded-xl bg-[#767680]/12 text-[11px] font-semibold text-black cursor-pointer transition-transform active:scale-95"
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5" hidden={!isGuest || activeMethod !== 'pdf'}>
                <span className="text-[11px] font-semibold text-[#8E8E93]">No statement handy? Try a sample:</span>
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(SAMPLE_STATEMENTS) as SampleStatementId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleLoadSample(id)}
                      className="py-2 px-2.5 rounded-xl bg-[#767680]/12 text-[11px] font-semibold text-black cursor-pointer transition-transform active:scale-95"
                    >
                      {SAMPLE_STATEMENTS[id].label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Method 2: Screenshot Upload */
            <div className="space-y-4">
              <div className="bg-[#007AFF]/10 rounded-xl p-3 text-[#0040DD] flex items-start gap-2.5">
                <ImageIcon className="w-4 h-4 text-[#007AFF] shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-xs text-[#0040DD]">
                    Quick Screenshot Upload (Fast Visual Refresh)
                  </div>
                  <p className="text-[11px] text-[#0040DD] mt-0.5 leading-relaxed">
                    Upload your EasyEquities Account Allocation pie chart or wallet screenshot.
                  </p>
                </div>
              </div>

              {/* Screenshot Dropzone */}
              <div
                onClick={() => screenshotInputRef.current?.click()}
                {...dropFile(handleScreenshotFile)}
                className="border-2 border-dashed border-[#C6C6C8] hover:border-[#007AFF] rounded-xl p-5 text-center bg-[#F2F2F7] hover:bg-[#007AFF]/5 transition-all cursor-pointer group"
              >
                <input
                  type="file"
                  ref={screenshotInputRef}
                  onChange={pickFile(handleScreenshotFile)}
                  accept={STATEMENT_ACCEPT}
                  className="hidden"
                />
                <div className="w-10 h-10 rounded-full bg-white shadow-xs border border-[#C6C6C8]/60 mx-auto flex items-center justify-center text-[#007AFF] group-hover:scale-110 transition-transform">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="font-bold text-black mt-2">
                  {screenshotFileName ? screenshotFileName : 'Drop EasyEquities screenshot here'}
                </div>
                <p className="text-[11px] text-[#8E8E93] mt-0.5">
                  PNG, JPG, or WebP screenshot from EasyEquities app
                </p>
              </div>

              {/* Sample Screenshots */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[#8E8E93]">
                  Or test with sample EasyEquities screenshot:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleLoadDemoScreenshot('EE_Account_Allocation_Overview.png')
                    }
                    className="p-2.5 text-left rounded-lg border border-[#C6C6C8]/60 bg-white hover:bg-[#F2F2F7] text-[11px] transition-all"
                  >
                    <div className="font-bold text-black">
                      📊 Account Allocation Overview
                    </div>
                    <div className="text-[10px] text-[#8E8E93] mt-0.5">
                      TFSA: 54.99% · ZAR: 26.51% · USD: 18.50%
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleLoadDemoScreenshot('EE_USD_Wallet_Holdings.png')
                    }
                    className="p-2.5 text-left rounded-lg border border-[#C6C6C8]/60 bg-white hover:bg-[#F2F2F7] text-[11px] transition-all"
                  >
                    <div className="font-bold text-black">
                      🇺🇸 USD Wallet Holdings
                    </div>
                    <div className="text-[10px] text-[#8E8E93] mt-0.5">
                      $2,133.41 across 6 stocks (MU, NOK, AMZN, NVDA...)
                    </div>
                  </button>
                </div>
              </div>

              {/* Screenshot Preview & Extracted confirmation table */}
              {screenshotPreview && (
                <div className="space-y-3 pt-2">
                  <div className="bg-[#1C1C1E] text-white rounded-xl p-3">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-bold text-[#C7C7CC]">Screenshot Extracted Preview</span>
                      <span className="text-[#34C759] tabular-nums text-[10px]">
                        OCR Match: 100%
                      </span>
                    </div>
                    <img
                      src={screenshotPreview}
                      alt="Uploaded EasyEquities Preview"
                      className="max-h-32 mx-auto rounded border border-white/10 object-contain"
                    />
                  </div>

                  {isProcessingScreenshot ? (
                    <div className="p-4 text-center text-[#8E8E93] bg-[#F2F2F7] rounded-xl">
                      <div className="w-5 h-5 border-2 border-[#007AFF] border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                      <span>Parsing EasyEquities account tokens & tickers...</span>
                    </div>
                  ) : screenshotExtracted ? (
                    <div className="bg-[#34C759]/10 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-[#248A3D] font-bold text-xs">
                          <CheckCircle2 className="w-4 h-4 text-[#34C759]" />
                          <span>Verified Extracted Data</span>
                        </div>
                        <span className="text-[11px] tabular-nums font-bold text-[#248A3D]">
                          3 Buckets · R184 482,24
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                        <div className="bg-white p-2 rounded border border-[#34C759]/30">
                          <span className="text-[#8E8E93] block text-[10px]">TFSA</span>
                          <strong className="text-black tabular-nums">54.99%</strong>
                        </div>
                        <div className="bg-white p-2 rounded border border-[#34C759]/30">
                          <span className="text-[#8E8E93] block text-[10px]">ZAR</span>
                          <strong className="text-black tabular-nums">26.51%</strong>
                        </div>
                        <div className="bg-white p-2 rounded border border-[#34C759]/30">
                          <span className="text-[#8E8E93] block text-[10px]">USD</span>
                          <strong className="text-black tabular-nums">18.50%</strong>
                        </div>
                      </div>

                      <button
                        onClick={() => handleApply(screenshotExtracted)}
                        className="w-full py-2.5 bg-[#007AFF] text-white font-semibold rounded-xl text-[13px] flex items-center justify-center gap-1.5 transition-transform cursor-pointer active:scale-98"
                      >
                        <span>Apply Extracted Data to EquiLens SA</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {/* Opt-in: tell us about a holding we couldn't read, or the broker you'd like next */}
          <div className="text-center pt-1 pb-3">
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              className="py-2 px-3 text-[12px] font-semibold text-[#007AFF] cursor-pointer hover:underline underline-offset-2"
            >
              Something look off or use another broker?
            </button>
          </div>
          {feedbackOpen && (
            <ParserFeedbackModal
              unmatchedNames={Array.from(new Set((statement?.holdings ?? []).filter(rowNeedsTicker).map((h) => h.name)))}
              onClose={() => setFeedbackOpen(false)}
            />
          )}
      </div>
    </Sheet>
  );
};
