// Bilingual UI strings (English and Italian) and formatting helpers.
// Report content itself arrives as { en, it } objects from the API.

import { VISIBILITY_DICT } from "./i18n-visibility.js";

const STORAGE_KEY = "geocheck.lang";

const DICT = {
  en: {
    appName: "geocheck",
    appTagline: "SEO + GEO local audit",
    skipToContent: "Skip to main content",
    navNewAudit: "New audit",
    langToggleLabel: "Switch language to Italian",
    langShort: "EN",
    themeLight: "Light",
    themeDark: "Dark",
    themeToggleToDark: "Switch to dark theme",
    themeToggleToLight: "Switch to light theme",
    mockBanner: "Mock preview mode: using local fixture data instead of the live server.",

    // Start view
    startEyebrow: "Google Search + AI Answer Engines",
    startTitle: "See how search engines and AI assistants read your site.",
    startLead: "Run a local check on any public website, localhost dev server, or folder on disk. You get two separate 0-100 scores, one for SEO and one for GEO, with concrete fixes ranked by impact.",
    targetLabel: "Website URL or local folder",
    targetPlaceholder: "example.com, http://localhost:3000, or C:\\sites\\my-site",
    targetHelper: "Enter a public domain, a localhost URL, or an absolute folder path on your machine.",
    targetExamplesLabel: "Examples:",
    targetEmptyError: "Enter a website URL or a local folder path to start.",
    analyzeBtn: "Analyze site",
    analyzingBtn: "Starting...",
    optionsSummary: "Audit options",
    optMaxPagesLabel: "Max pages to inspect",
    optMaxPagesHint: "Default is 30. Higher numbers take longer.",
    optPhonePrefixLabel: "Phone country prefix",
    optPhonePrefixPlaceholder: "+1 or +39",
    optPhonePrefixHint: "Optional. Helps compare local phone numbers in links and JSON-LD.",
    optPageSpeedLabel: "Include mobile PageSpeed check",
    optPageSpeedHint: "Calls Google PageSpeed Insights for the home page (public URLs only).",

    // History
    historyTitle: "Recent audits",
    historySubtitle: "Saved locally on this machine. Open any run to inspect or simulate fixes.",
    historyEmpty: "No audits yet. Run your first check above to see results here.",
    historyLoading: "Loading audit history...",
    historyLoadError: "Could not load audit history.",
    historyColTarget: "Target",
    historyColDate: "Date",
    historyColSeo: "SEO",
    historyColGeo: "GEO",
    historyColTrend: "Trend",
    historyColFindings: "Findings",
    historyColActions: "Actions",
    historyOpen: "Open",
    historyDelete: "Delete",
    historyDeleteConfirm: "Remove this run from local history?",
    historyConfirmYes: "Remove",
    historyConfirmCancel: "Cancel",
    historyDeleted: "Run removed from history.",
    kindUrl: "URL",
    kindFolder: "Folder",
    runsCount: "{count} runs",
    findingsCount: "{count} issues",

    // Progress view
    progressEyebrow: "Audit in progress",
    progressTitle: "Checking your site",
    progressSubtitle: "Fetching pages, reading crawler rules, and scoring SEO and GEO signals.",
    progressElapsed: "Elapsed: {seconds}s",
    progressLogTitle: "Live activity",
    progressWaiting: "Waiting for the audit engine...",
    phase_start: "Start",
    phase_home: "Home page",
    phase_robots: "robots.txt",
    phase_sitemap: "Sitemap",
    phase_pages: "Pages",
    phase_canonical: "Canonicals",
    phase_pagespeed: "PageSpeed",
    phase_scoring: "Scoring",
    errorTitle: "Audit could not finish",
    errorUnreachableTitle: "The site did not answer",
    errorUnreachableBody: "geocheck could not reach this address, so nothing was checked and no score was invented.",
    errorUnreachableTips: [
      "Check the domain spelling or protocol (http vs https).",
      "If it is a localhost URL, make sure the local server is running.",
      "If it is a local folder, check that the path exists on this computer.",
      "Some firewalls or offline networks block requests."
    ],
    errorNotFoundTitle: "Audit not found",
    errorNotFoundBody: "This run id does not exist or was deleted from local history.",
    errorBadRequestTitle: "Invalid audit request",
    errorInternalTitle: "Something went wrong during the audit",
    retryBtn: "Try again",
    backToStartBtn: "Back to start",

    // Report header & meta
    reportBack: "All audits",
    reportPagesAnalysed: "{count} pages inspected",
    reportPageAnalysedOne: "1 page inspected",
    scoresRegion: "SEO and GEO scores",
    reportDuration: "{seconds}s",
    reportExportJson: "Download JSON",
    reportPrint: "Print / PDF",
    reportLoading: "Loading report...",
    reportDeltaPrev: "vs {date}",
    reportDeltaSame: "No change vs {date}",
    reportNotesHeading: "Measurement notes",

    // Score cards & bands
    scoreSeoName: "SEO",
    scoreSeoDesc: "Findable on Google and Bing",
    scoreGeoName: "GEO",
    scoreGeoDesc: "Readable and quotable by AI answer engines",
    band_excellent: "Excellent",
    band_good: "Good",
    band_fair: "Fair",
    band_poor: "Poor",
    band_unmeasured: "Not measured",
    pillarWeight: "{pct}% weight",
    pillarIssuesCountOne: "1 open",
    pillarIssuesCount: "{count} open",
    pillarClean: "All clear",
    pillarNotMeasured: "Not measured",
    pillarFilterHint: "Click any pillar to filter findings below.",
    pillarClearFilter: "Clear pillar filter",

    // Simulator
    simBannerTitle: "What-if simulation active",
    simBannerCount: "{count} of {total} findings marked as fixed",
    simCurrentLabel: "Current",
    simSimulatedLabel: "Simulated",
    simResetBtn: "Reset simulation",
    simMarkAllBtn: "Simulate all fixed",
    simHint: "Check off any finding below to see how much your SEO and GEO scores move.",
    simToggleLabel: "Mark as fixed",
    simToggleActive: "Simulated fix",

    // Tabs
    tabImprove: "Where to improve",
    tabPages: "Pages",
    tabEvidence: "Evidence",

    // Findings & filters
    quickWinsBtn: "Quick wins",
    quickWinsHint: "Fast fixes sorted by biggest point gain",
    filterScoreLabel: "Score",
    filterScoreAll: "All scores",
    filterScoreSeo: "SEO only",
    filterScoreGeo: "GEO only",
    filterScoreBoth: "Affects both SEO & GEO",
    filterPillarLabel: "Pillar",
    filterPillarAll: "All pillars",
    filterSeverityLabel: "Severity",
    filterSeverityAll: "All severities",
    filterEffortLabel: "Effort",
    filterEffortAll: "All efforts",
    filterSearchLabel: "Search",
    filterSearchPlaceholder: "Title, rule, or page path...",
    filterPageChip: "Page: {path}",
    filterResetBtn: "Reset filters",
    findingsShown: "Showing {shown} of {total} findings",
    findingsEmptyFiltered: "No findings match the current filters.",
    findingsEmptyNone: "No issues found in this audit.",

    // Severity & Effort labels
    sev_high: "High",
    sev_medium: "Medium",
    sev_low: "Low",
    sev_info: "Info",
    eff_quick: "Quick fix",
    eff_medium: "Medium effort",
    eff_large: "Larger change",

    // Finding details
    impactSeo: "+{gain} SEO",
    impactGeo: "+{gain} GEO",
    findingPagesCountOne: "1 page",
    findingPagesCount: "{count} pages",
    findingSiteWide: "Site-wide",
    findingExpand: "Show steps",
    findingCollapse: "Hide steps",
    findingWhy: "Why it matters",
    findingHow: "How to fix it",
    findingSnippet: "Example snippet",
    findingCopy: "Copy",
    findingCopied: "Copied",
    findingCopyFail: "Copy failed",
    findingWhere: "Affected pages",
    findingMessages: "Measured details",
    findingRuleId: "Rule",
    findingLearnMore: "Read official guide",

    // Already good (checks)
    checksTitle: "Already good & not measured",
    checksSummary: "{passed} passed, {unmeasured} not measured",
    checksPassed: "Passed",
    checksNotMeasured: "Not measured",
    checksEmpty: "No passing checks recorded.",

    // Pages tab
    pagesTitle: "Inspected pages",
    pagesSubtitle: "Click a page to inspect the specific findings measured on it. Per-page scores exclude site-wide issues.",
    pagesSortLabel: "Sort by",
    pagesColPath: "Page",
    pagesColStatus: "Status",
    pagesColWords: "Words",
    pagesColSeo: "SEO",
    pagesColGeo: "GEO",
    pagesColIssues: "Issues",
    pagesNoTitle: "No title",
    pagesNotLoaded: "Did not load",
    pagesInSitemap: "In sitemap",
    pagesNotInSitemap: "Not in sitemap",
    pagesJsonLd: "Structured data",
    pagesNone: "None",
    pagesAnswerBlocks: "Answer blocks",
    pagesQuestionHeadings: "Question headings",
    pagesFindingsTitle: "Findings on this page",
    pagesNoFindings: "No page-specific issues recorded here.",
    pagesFilterInImprove: "View in Where to improve",

    // Evidence tab
    evidenceTitle: "Measured site evidence",
    evidenceDisclaimer: "These values reflect what geocheck observed during this run. They are diagnostic signals, not guarantees of search ranking or AI citation.",
    evidenceBotsTitle: "AI & search crawler access",
    evidenceBotsCalloutTitle: "Training bots and search bots are separate",
    evidenceBotsCalloutBody: "Blocking AI training bots (like GPTBot or Google-Extended) opts out of model training and does NOT hide your site from AI search answers. Search crawlers (Googlebot, Bingbot, OAI-SearchBot, PerplexityBot, Claude-SearchBot) control search indexing. User-triggered fetchers run when a person asks an assistant to open a link and are informational.",
    botKind_search: "Search crawlers",
    botKind_searchDesc: "Index pages for traditional and AI search answers.",
    botKind_training: "AI training crawlers",
    botKind_trainingDesc: "Collect text for model training. Blocking them does not block AI search.",
    botKind_user: "User-triggered fetchers",
    botKind_userDesc: "Fetch a page on demand when a user pastes or asks about a link. Informational.",
    botColName: "Bot",
    botColStatus: "Access",
    botColGroup: "robots.txt group",
    botStatus_allowed: "Allowed",
    botStatus_partial: "Partial",
    botStatus_blocked: "Blocked",
    botStatus_unknown: "Unknown",

    evidenceRobotsTitle: "robots.txt",
    evidenceRobotsStatus: "HTTP status",
    evidenceRobotsSitemaps: "Sitemaps declared",
    evidenceRobotsRaw: "Raw file",
    evidenceRobotsEmpty: "No robots.txt body was retrieved.",

    evidenceLlmsTitle: "llms.txt",
    evidenceLlmsPresent: "Present",
    evidenceLlmsAbsent: "Not found",
    evidenceLlmsUnknown: "Not measured",
    evidenceLlmsNote: "llms.txt is optional. No major AI engine currently requires it to cite your site.",

    evidenceSitemapTitle: "Sitemap & crawl coverage",
    evidenceHomeTitle: "Home response",
    evidenceDiscovered: "Pages discovered",
    evidenceAudited: "Pages inspected",
    evidenceSitemapUrls: "URLs in sitemap",
    evidenceSitemapChecked: "Sitemap URLs checked",
    evidenceTruncated: "Sample limit reached: not every page on the site was checked.",
    evidenceDiscoveryCrawl: "Discovered via internal links (no usable sitemap)",
    evidenceDiscoverySitemap: "Discovered via sitemap and internal links",
    evidenceRedirects: "Redirects",

    evidenceNapTitle: "Contact consistency (NAP)",
    evidencePhonesLinks: "Phones in tel: links",
    evidencePhonesJsonLd: "Phones in structured data",
    evidenceEmails: "Email addresses",
    evidenceWhatsapp: "WhatsApp link",
    evidenceYes: "Yes",
    evidenceNo: "No",
    evidenceNapMismatch: "Phone numbers differ between clickable links and structured data.",
    evidenceNapMatch: "Phone numbers match across links and structured data.",

    evidenceGeoTitle: "Quotable content stats",
    evidenceQuestionHeadings: "Question headings",
    evidenceAnswerBlocks: "40-60 word answer blocks",
    evidenceNearBlocks: "Near-length paragraphs",
    evidenceBlocksMeasured: "Lead paragraphs measured",
    evidenceGeoNote: "These are writing heuristics for quotability, not proof of AI citations.",

    evidencePageSpeedTitle: "Mobile PageSpeed Insights",
    evidencePageSpeedNotRun: "PageSpeed was not enabled for this run. Turn it on in Audit options on the start screen to measure mobile speed.",
    evidencePsPerf: "Performance",
    evidencePsSeo: "SEO",
    evidencePsA11y: "Accessibility",

    footerNote: "geocheck runs locally on your machine. Scores summarize measured checks and do not guarantee search rankings or AI citations."
  },

  it: {
    appName: "geocheck",
    appTagline: "Controllo locale SEO + GEO",
    skipToContent: "Vai al contenuto principale",
    navNewAudit: "Nuova analisi",
    langToggleLabel: "Cambia lingua in inglese",
    langShort: "IT",
    themeLight: "Chiaro",
    themeDark: "Scuro",
    themeToggleToDark: "Passa al tema scuro",
    themeToggleToLight: "Passa al tema chiaro",
    mockBanner: "Modalità anteprima locale: stai vedendo dati di esempio invece del server reale.",

    // Start view
    startEyebrow: "Google + Assistenti AI",
    startTitle: "Scopri come ti vedono Google e gli assistenti AI.",
    startLead: "Analizza in locale qualsiasi sito online, un server di sviluppo o una cartella sul computer. Ottieni due punteggi separati da 0 a 100, uno per la SEO e uno per la GEO, con gli interventi ordinati per impatto.",
    targetLabel: "Indirizzo del sito o cartella locale",
    targetPlaceholder: "example.com, http://localhost:3000 oppure C:\\siti\\mio-sito",
    targetHelper: "Inserisci un sito pubblico, un indirizzo localhost o il percorso completo di una cartella sul tuo computer.",
    targetExamplesLabel: "Esempi:",
    targetEmptyError: "Inserisci l'indirizzo di un sito o il percorso di una cartella per iniziare.",
    analyzeBtn: "Analizza",
    analyzingBtn: "Avvio in corso...",
    optionsSummary: "Opzioni di analisi",
    optMaxPagesLabel: "Numero massimo di pagine",
    optMaxPagesHint: "Predefinito: 30. Con più pagine l'analisi dura un po' di più.",
    optPhonePrefixLabel: "Prefisso telefonico del paese",
    optPhonePrefixPlaceholder: "+39",
    optPhonePrefixHint: "Facoltativo. Aiuta a confrontare i numeri di telefono tra pagina e dati strutturati.",
    optPageSpeedLabel: "Includi la velocità da telefono (PageSpeed)",
    optPageSpeedHint: "Misura la velocità della home con Google PageSpeed Insights (solo siti pubblici).",

    // History
    historyTitle: "Analisi recenti",
    historySubtitle: "Salvate sul tuo computer. Apri una vecchia analisi per rivederla o simulare modifiche.",
    historyEmpty: "Nessuna analisi salvata. Avvia il primo controllo qui sopra.",
    historyLoading: "Carico lo storico...",
    historyLoadError: "Non riesco a caricare lo storico delle analisi.",
    historyColTarget: "Sito o cartella",
    historyColDate: "Data",
    historyColSeo: "SEO",
    historyColGeo: "GEO",
    historyColTrend: "Andamento",
    historyColFindings: "Problemi",
    historyColActions: "Azioni",
    historyOpen: "Apri",
    historyDelete: "Elimina",
    historyDeleteConfirm: "Vuoi rimuovere questa analisi dallo storico?",
    historyConfirmYes: "Elimina",
    historyConfirmCancel: "Annulla",
    historyDeleted: "Analisi eliminata dallo storico.",
    kindUrl: "Sito",
    kindFolder: "Cartella",
    runsCount: "{count} analisi",
    findingsCount: "{count} punti",

    // Progress view
    progressEyebrow: "Analisi in corso",
    progressTitle: "Sto controllando il sito",
    progressSubtitle: "Leggo le pagine, controllo le regole per i crawler e calcolo i punteggi SEO e GEO.",
    progressElapsed: "Tempo trascorso: {seconds}s",
    progressLogTitle: "Passaggi in tempo reale",
    progressWaiting: "In attesa del motore di analisi...",
    phase_start: "Avvio",
    phase_home: "Home page",
    phase_robots: "robots.txt",
    phase_sitemap: "Sitemap",
    phase_pages: "Pagine",
    phase_canonical: "URL canonici",
    phase_pagespeed: "PageSpeed",
    phase_scoring: "Punteggi",
    errorTitle: "L'analisi non si è conclusa",
    errorUnreachableTitle: "Il sito non ha risposto",
    errorUnreachableBody: "geocheck non è riuscito a raggiungere questo indirizzo, quindi non è stato controllato nulla e non è stato inventato alcun punteggio.",
    errorUnreachableTips: [
      "Controlla di aver scritto bene l'indirizzo o il protocollo (http o https).",
      "Se è un indirizzo localhost, verifica che il server locale sia acceso.",
      "Se è una cartella locale, controlla che il percorso esista davvero su questo computer.",
      "A volte un firewall o la connessione assente bloccano la richiesta."
    ],
    errorNotFoundTitle: "Analisi non trovata",
    errorNotFoundBody: "Questo codice analisi non esiste o è stato eliminato dallo storico locale.",
    errorBadRequestTitle: "Richiesta non valida",
    errorInternalTitle: "Qualcosa è andato storto durante l'analisi",
    retryBtn: "Riprova",
    backToStartBtn: "Torna all'inizio",

    // Report header & meta
    reportBack: "Tutte le analisi",
    reportPagesAnalysed: "{count} pagine analizzate",
    reportPageAnalysedOne: "1 pagina analizzata",
    scoresRegion: "Punteggi SEO e GEO",
    reportDuration: "{seconds}s",
    reportExportJson: "Scarica JSON",
    reportPrint: "Stampa / PDF",
    reportLoading: "Carico il report...",
    reportDeltaPrev: "rispetto al {date}",
    reportDeltaSame: "Invariato rispetto al {date}",
    reportNotesHeading: "Note sulla misurazione",

    // Score cards & bands
    scoreSeoName: "SEO",
    scoreSeoDesc: "Trovabile su Google e Bing",
    scoreGeoName: "GEO",
    scoreGeoDesc: "Leggibile e citabile dagli assistenti AI",
    band_excellent: "Ottimo",
    band_good: "Buono",
    band_fair: "Migliorabile",
    band_poor: "Critico",
    band_unmeasured: "Non misurato",
    pillarWeight: "peso {pct}%",
    pillarIssuesCountOne: "1 aperto",
    pillarIssuesCount: "{count} aperti",
    pillarClean: "Tutto a posto",
    pillarNotMeasured: "Non misurato",
    pillarFilterHint: "Clicca su un'area per filtrare gli interventi qui sotto.",
    pillarClearFilter: "Togli filtro area",

    // Simulator
    simBannerTitle: "Simulazione attiva",
    simBannerCount: "{count} su {total} interventi segnati come risolti",
    simCurrentLabel: "Attuale",
    simSimulatedLabel: "Simulato",
    simResetBtn: "Azzera simulazione",
    simMarkAllBtn: "Simula tutti risolti",
    simHint: "Spunta qualsiasi punto qui sotto per vedere subito di quanto salgono SEO e GEO.",
    simToggleLabel: "Segna come risolto",
    simToggleActive: "Risolto (simulato)",

    // Tabs
    tabImprove: "Dove migliorare",
    tabPages: "Pagine",
    tabEvidence: "Dati raccolti",

    // Findings & filters
    quickWinsBtn: "Interventi rapidi",
    quickWinsHint: "Modifiche veloci ordinate per guadagno di punti",
    filterScoreLabel: "Punteggio",
    filterScoreAll: "Tutti",
    filterScoreSeo: "Solo SEO",
    filterScoreGeo: "Solo GEO",
    filterScoreBoth: "Sia SEO che GEO",
    filterPillarLabel: "Area",
    filterPillarAll: "Tutte le aree",
    filterSeverityLabel: "Priorità",
    filterSeverityAll: "Tutte",
    filterEffortLabel: "Impegno",
    filterEffortAll: "Qualsiasi",
    filterSearchLabel: "Cerca",
    filterSearchPlaceholder: "Titolo, regola o pagina...",
    filterPageChip: "Pagina: {path}",
    filterResetBtn: "Azzera filtri",
    findingsShown: "{shown} di {total} interventi mostrati",
    findingsEmptyFiltered: "Nessun intervento corrisponde ai filtri scelti.",
    findingsEmptyNone: "Nessun problema rilevato in questa analisi.",

    // Severity & Effort labels
    sev_high: "Alta",
    sev_medium: "Media",
    sev_low: "Bassa",
    sev_info: "Consiglio",
    eff_quick: "Veloce",
    eff_medium: "Medio",
    eff_large: "Impegnativo",

    // Finding details
    impactSeo: "+{gain} SEO",
    impactGeo: "+{gain} GEO",
    findingPagesCountOne: "1 pagina",
    findingPagesCount: "{count} pagine",
    findingSiteWide: "Tutto il sito",
    findingExpand: "Vedi come fare",
    findingCollapse: "Chiudi",
    findingWhy: "Perché conta",
    findingHow: "Come sistemarlo",
    findingSnippet: "Esempio pronto da copiare",
    findingCopy: "Copia",
    findingCopied: "Copiato",
    findingCopyFail: "Copia non riuscita",
    findingWhere: "Pagine interessate",
    findingMessages: "Cosa è stato misurato",
    findingRuleId: "Regola",
    findingLearnMore: "Guida ufficiale",

    // Already good (checks)
    checksTitle: "Già a posto e non misurati",
    checksSummary: "{passed} superati, {unmeasured} non misurati",
    checksPassed: "A posto",
    checksNotMeasured: "Non misurato",
    checksEmpty: "Nessun controllo superato registrato.",

    // Pages tab
    pagesTitle: "Pagine analizzate",
    pagesSubtitle: "Clicca una pagina per vedere i problemi trovati proprio lì. I punteggi per pagina non contano i problemi globali del sito.",
    pagesSortLabel: "Ordina per",
    pagesColPath: "Pagina",
    pagesColStatus: "Stato",
    pagesColWords: "Parole",
    pagesColSeo: "SEO",
    pagesColGeo: "GEO",
    pagesColIssues: "Problemi",
    pagesNoTitle: "Senza titolo",
    pagesNotLoaded: "Non caricata",
    pagesInSitemap: "In sitemap",
    pagesNotInSitemap: "Fuori sitemap",
    pagesJsonLd: "Dati strutturati",
    pagesNone: "Nessuno",
    pagesAnswerBlocks: "Paragrafi risposta",
    pagesQuestionHeadings: "Titoli domanda",
    pagesFindingsTitle: "Problemi su questa pagina",
    pagesNoFindings: "Nessun problema specifico rilevato su questa pagina.",
    pagesFilterInImprove: "Mostra in Dove migliorare",

    // Evidence tab
    evidenceTitle: "Dati raccolti dal sito",
    evidenceDisclaimer: "Questi dati mostrano ciò che geocheck ha letto durante il controllo. Sono segnali utili per migliorare, non una garanzia di posizionamento o citazione.",
    evidenceBotsTitle: "Accesso dei bot di ricerca e AI",
    evidenceBotsCalloutTitle: "Bot di addestramento e bot di ricerca sono separati",
    evidenceBotsCalloutBody: "Bloccare i bot di addestramento AI (come GPTBot o Google-Extended) evita l'uso dei testi per addestrare i modelli e NON ti nasconde dalle risposte di ricerca AI. I bot di ricerca (Googlebot, Bingbot, OAI-SearchBot, PerplexityBot, Claude-SearchBot) gestiscono la presenza nei risultati. I bot attivati dall'utente leggono una pagina solo quando qualcuno incolla il link in chat e hanno valore puramente informativo.",
    botKind_search: "Bot di ricerca",
    botKind_searchDesc: "Indicizzano le pagine per Google, Bing e le risposte di ricerca AI.",
    botKind_training: "Bot di addestramento AI",
    botKind_trainingDesc: "Raccolgono testi per addestrare i modelli. Bloccarli non blocca la ricerca AI.",
    botKind_user: "Lettori su richiesta dell'utente",
    botKind_userDesc: "Aprono la pagina solo quando una persona chiede all'assistente di leggerla. Informativo.",
    botColName: "Bot",
    botColStatus: "Accesso",
    botColGroup: "Gruppo in robots.txt",
    botStatus_allowed: "Consentito",
    botStatus_partial: "Parziale",
    botStatus_blocked: "Bloccato",
    botStatus_unknown: "Sconosciuto",

    evidenceRobotsTitle: "robots.txt",
    evidenceRobotsStatus: "Stato HTTP",
    evidenceRobotsSitemaps: "Sitemap dichiarate",
    evidenceRobotsRaw: "Contenuto del file",
    evidenceRobotsEmpty: "Nessun contenuto robots.txt ricevuto.",

    evidenceLlmsTitle: "llms.txt",
    evidenceLlmsPresent: "Presente",
    evidenceLlmsAbsent: "Assente",
    evidenceLlmsUnknown: "Non misurato",
    evidenceLlmsNote: "llms.txt è facoltativo: nessun grande assistente AI lo richiede per citare un sito.",

    evidenceSitemapTitle: "Sitemap e copertura dell'analisi",
    evidenceHomeTitle: "Risposta della home",
    evidenceDiscovered: "Pagine trovate",
    evidenceAudited: "Pagine analizzate",
    evidenceSitemapUrls: "Indirizzi nella sitemap",
    evidenceSitemapChecked: "Indirizzi sitemap verificati",
    evidenceTruncated: "Limite di pagine raggiunto: non tutte le pagine del sito sono state controllate.",
    evidenceDiscoveryCrawl: "Trovate tramite link interni (nessuna sitemap utilizzabile)",
    evidenceDiscoverySitemap: "Trovate tramite sitemap e link interni",
    evidenceRedirects: "Reindirizzamenti",

    evidenceNapTitle: "Coerenza dei contatti",
    evidencePhonesLinks: "Telefoni nei link cliccabili",
    evidencePhonesJsonLd: "Telefoni nei dati strutturati",
    evidenceEmails: "Indirizzi email",
    evidenceWhatsapp: "Link WhatsApp",
    evidenceYes: "Sì",
    evidenceNo: "No",
    evidenceNapMismatch: "I numeri di telefono nei link e nei dati strutturati non coincidono.",
    evidenceNapMatch: "I numeri di telefono coincidono tra link e dati strutturati.",

    evidenceGeoTitle: "Struttura dei testi citabili",
    evidenceQuestionHeadings: "Titoli a forma di domanda",
    evidenceAnswerBlocks: "Risposte brevi (40-60 parole)",
    evidenceNearBlocks: "Paragrafi quasi della lunghezza ideale",
    evidenceBlocksMeasured: "Primi paragrafi misurati",
    evidenceGeoNote: "Sono indicatori sulla chiarezza dei testi, non prove che un'AI ti citerà.",

    evidencePageSpeedTitle: "Velocità da telefono (PageSpeed)",
    evidencePageSpeedNotRun: "PageSpeed non era attivo in questa analisi. Attivalo nelle opzioni all'inizio per misurare la velocità da telefono.",
    evidencePsPerf: "Prestazioni",
    evidencePsSeo: "SEO",
    evidencePsA11y: "Accessibilità",

    footerNote: "geocheck gira in locale sul tuo computer. I punteggi riassumono i controlli eseguiti e non garantiscono posizioni su Google o citazioni nelle AI."
  }
};

export function detectLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "it") return saved;
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  const nav = (typeof navigator !== "undefined" && (navigator.language || (navigator.languages && navigator.languages[0]))) || "en";
  return /^it\b/i.test(nav) ? "it" : "en";
}

export function saveLang(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Ignore storage access errors.
  }
}

export function t(lang, key, vars) {
  const own = DICT[lang] ? lang : "en";
  let value = DICT[own][key] ?? VISIBILITY_DICT[own][key] ?? DICT.en[key] ?? key;
  if (typeof value !== "string") return value;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      value = value.replaceAll(`{${k}}`, String(v));
    }
  }
  return value;
}

export function pickText(textObj, lang) {
  if (!textObj) return "";
  if (typeof textObj === "string") return textObj;
  return textObj[lang] || textObj.en || textObj.it || "";
}

export function formatDate(iso, lang, withTime = false) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const locale = lang === "it" ? "it-IT" : "en-US";
  const opts = withTime
    ? { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
    : { year: "numeric", month: "short", day: "numeric" };
  try {
    return new Intl.DateTimeFormat(locale, opts).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

/** A 0-1 rate as a whole percentage. */
export function formatPct(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

export function formatGain(gain) {
  const num = Number(gain) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}
