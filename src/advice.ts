import type { Finding, Text } from "./dashboard/contract.js";

type Advice = Pick<Finding, "title" | "why" | "how" | "snippet" | "effort" | "learnMore"> & { passedTitle: Text };
type Pair = [en: string, it: string];
const text = ([en, it]: Pair): Text => ({ en, it });
const advice = (title: Pair, passed: Pair, why: Pair, how: Pair, options: Partial<Pick<Advice, "effort" | "snippet" | "learnMore">> = {}): Advice =>
  ({ title: text(title), passedTitle: text(passed), why: text(why), how: [text(how)], effort: "quick", ...options });
const snippet = (language: NonNullable<Advice["snippet"]>["language"], code: string) => ({ snippet: { language, code } });

export const ADVICE: Readonly<Record<string, Advice>> = {
  "home-status": advice(
    ["Home page unavailable", "Home page non disponibile"], ["Home page returns 200", "La home si apre correttamente"],
    ["Search engines and visitors need a working home page.", "Ai visitatori e ai motori di ricerca serve una home che si apra."],
    ["Check the home route in your hosting settings and restore a successful HTTP 200 response.", "Controlla nelle impostazioni dell'hosting dove punta la home e ripristina una risposta HTTP 200."], { effort: "medium" }),
  "bot-protection": advice(
    ["Bot protection answered instead of the site", "La protezione anti-bot ha risposto al posto del sito"],
    ["Pages answered without a bot challenge", "Le pagine rispondono senza blocchi anti-bot"],
    ["The audit could not read the pages, and the same protection may also stop search or AI crawlers you want to let in.", "L'analisi non ha potuto leggere le pagine, e la stessa protezione potrebbe bloccare anche i crawler dei motori di ricerca o delle AI che vuoi far entrare."],
    ["In your bot protection settings, check which verified search and AI crawlers are allowed, then confirm in Search Console and in the server logs that they receive the real pages.", "Nelle impostazioni della protezione anti-bot controlla quali crawler verificati di motori di ricerca e AI sono ammessi, poi verifica in Search Console e nei log del server che ricevano le pagine vere."],
    { effort: "medium" }),
  "http-not-https": advice(
    ["HTTP does not lead to HTTPS", "La versione HTTP non porta a HTTPS"], ["HTTP leads to HTTPS", "La versione HTTP porta a HTTPS"],
    ["Visitors can reach an insecure version or a broken entry point.", "Chi visita il sito può finire su una versione non sicura o su un indirizzo che non funziona."],
    ["Enable HTTPS and permanently redirect the HTTP address to its HTTPS equivalent.", "Attiva HTTPS e imposta un reindirizzamento permanente da ogni indirizzo HTTP alla sua versione HTTPS."]),
  "redirect-chain": advice(
    ["Long redirect chain", "Troppi reindirizzamenti di seguito"], ["Short HTTP redirect chain", "Pochi passaggi dalla versione HTTP"],
    ["Each redirect adds another request before the page loads.", "Ogni passaggio aggiunge una richiesta prima di aprire la pagina."],
    ["Point old addresses directly at the final address.", "Fai puntare i vecchi indirizzi direttamente a quello definitivo."]),
  "duplicate-host": advice(
    ["Two public versions of the site", "Due versioni pubbliche del sito"], ["One public site address", "Un solo indirizzo pubblico per il sito"],
    ["Duplicate hosts can divide links and crawl activity across copies.", "I link e le visite dei motori di ricerca possono distribuirsi tra le due copie."],
    ["Choose the address with or without www and permanently redirect the other version to it.", "Scegli l'indirizzo con o senza www e imposta un reindirizzamento permanente dall'altra versione."]),
  "robots-missing": advice(
    ["No robots.txt file", "Manca il file robots.txt"], ["Robots file found", "File robots.txt trovato"],
    ["Robots.txt declares crawler rules and can point to the sitemap.", "Robots.txt indica quali pagine i motori possono leggere e dove trovare la mappa del sito."],
    ["Publish a plain-text robots.txt at the root and add your sitemap address.", "Pubblica un file di testo robots.txt alla radice del sito e aggiungi l'indirizzo della mappa."],
    snippet("text", "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml")),
  "robots-unavailable": advice(
    ["Crawler rules unavailable", "Regole di accesso non disponibili"], ["Crawler rules could be checked", "Regole di accesso verificabili"],
    ["The response does not show which access rules apply.", "La risposta ricevuta non permette di capire quali regole di accesso valgono."],
    ["Check the server or firewall response for /robots.txt and retry the audit once it is accessible.", "Controlla come rispondono il server o il firewall a /robots.txt e riprova quando il file è accessibile."]),
  "robots-no-sitemap": advice(
    ["Robots.txt does not list a sitemap", "Robots.txt non indica la mappa del sito"], ["Robots.txt links to a sitemap", "Robots.txt indica la mappa del sito"],
    ["The sitemap link gives crawlers a place to discover your URLs.", "Il link alla mappa aiuta i motori a scoprire gli indirizzi delle pagine."],
    ["Add the full sitemap URL to robots.txt.", "Aggiungi a robots.txt l'indirizzo completo della mappa."],
    snippet("text", "Sitemap: https://example.com/sitemap.xml")),
  "search-bot-blocked": advice(
    ["Search crawler blocked site-wide", "Accesso al sito bloccato per un motore di ricerca"], ["No site-wide Googlebot or Bingbot block", "Nessun blocco generale per Googlebot o Bingbot"],
    ["Google or Bing may be unable to read the site's content.", "Google o Bing potrebbero non riuscire a leggere il contenuto del sito."],
    ["Change the robots.txt group that applies to the crawler and allow the pages you want found.", "Modifica in robots.txt le regole per quel motore e consenti l'accesso alle pagine che vuoi far trovare."]),
  "page-bot-blocked": advice(
    ["Search crawler blocked on specific pages", "Accesso bloccato su alcune pagine"], ["Audited pages allowed by crawler rules", "Accesso consentito alle pagine analizzate"],
    ["The crawler cannot read content at the affected URLs under the declared rules.", "Le regole pubblicate impediscono al motore di leggere quelle pagine."],
    ["Review the matching Allow and Disallow rules for each URL you want found.", "Rivedi le regole Allow e Disallow che si applicano a ogni pagina che vuoi far trovare."]),
  "user-fetch-restricted": advice(
    ["User-triggered fetches restricted", "Accessi su richiesta dell'utente limitati"], ["No site-wide restriction on user-triggered fetches", "Nessun blocco generale sugli accessi richiesti dagli utenti"],
    ["This setting concerns visits requested by users of an assistant and carries no visibility penalty in this audit.", "Questa regola riguarda le visite richieste dagli utenti di un assistente e non incide sul punteggio."],
    ["Keep the rule if intentional. Change it only if you want to allow these visits.", "Tieni la regola se è voluta. Cambiala solo se vuoi consentire queste visite."]),
  "sitemap-missing": advice(
    ["No readable sitemap", "Nessuna mappa del sito leggibile"], ["Readable sitemap found", "Mappa del sito leggibile"],
    ["A sitemap helps search engines discover public pages.", "La mappa del sito aiuta i motori di ricerca a scoprire le pagine pubbliche."],
    ["Publish a valid XML sitemap that lists public page URLs and point to it from robots.txt.", "Pubblica una mappa XML con gli indirizzi delle pagine pubbliche e aggiungi il link in robots.txt."],
    snippet("xml", '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://example.com/</loc></url>\n</urlset>')),
  "sitemap-foreign-urls": advice(
    ["Sitemap lists different site addresses", "La mappa contiene indirizzi di un altro sito"], ["Sitemap URLs match this site", "Gli indirizzi nella mappa appartengono al sito"],
    ["Unexpected hosts or protocols in a sitemap can send crawlers to old copies.", "Indirizzi o protocolli inattesi nella mappa possono mandare i motori verso vecchie copie."],
    ["Replace outdated URLs with the final HTTPS addresses for this site.", "Sostituisci i vecchi indirizzi con quelli HTTPS definitivi del sito."]),
  "sitemap-url-redirect": advice(
    ["Sitemap URLs redirect", "Alcuni indirizzi nella mappa reindirizzano"], ["No redirects among tested sitemap URLs", "Nessun reindirizzamento negli indirizzi verificati"],
    ["A sitemap is clearest when it lists final page addresses.", "La mappa è più chiara quando elenca gli indirizzi definitivi."],
    ["Replace redirecting entries with their final URLs.", "Sostituisci gli indirizzi che reindirizzano con la loro destinazione finale."]),
  "sitemap-url-error": advice(
    ["Sitemap URLs do not load", "Alcuni indirizzi nella mappa non si aprono"], ["Tested sitemap URLs respond successfully", "Gli indirizzi verificati nella mappa si aprono"],
    ["A sitemap can send crawlers to pages they cannot read.", "La mappa può portare i motori a pagine che non riescono a leggere."],
    ["Restore pages you want indexed and remove obsolete URLs from the sitemap.", "Ripristina le pagine che vuoi far trovare e togli dalla mappa gli indirizzi obsoleti."]),
  "page-noindex": advice(
    ["Page marked noindex", "Pagina esclusa dall'indice"], ["No additional indexing exclusions detected", "Nessun'altra esclusione dalla ricerca rilevata"],
    ["Noindex asks supporting search engines to leave the page out of results.", "Noindex chiede ai motori che lo supportano di escludere la pagina dai risultati."],
    ["Check whether the exclusion is intentional. Remove it only for pages you want in search.", "Verifica che l'esclusione sia voluta. Toglila solo dalle pagine che vuoi vedere nei risultati."]),
  "noindex-in-sitemap": advice(
    ["Noindex page listed in the sitemap", "Pagina esclusa dalla ricerca ma presente nella mappa"], ["Sitemap pages checked have no noindex instruction", "Nessuna esclusione sulle pagine verificate della mappa"],
    ["The sitemap advertises a URL that also asks to be left out of search.", "La mappa segnala una pagina che allo stesso tempo chiede di restare fuori dalla ricerca."],
    ["Remove the noindex directive or take the URL out of the sitemap, based on whether it should appear in search.", "Decidi se la pagina deve apparire nei risultati. Togli noindex se deve comparire, altrimenti rimuovila dalla mappa."]),
  "title-missing": advice(
    ["Page title missing", "Manca il titolo della pagina"], ["Page titles present", "Titoli delle pagine presenti"],
    ["The title gives search engines and visitors a concise description of the page.", "Il titolo dice ai motori e ai visitatori di cosa parla la pagina."],
    ["Add a descriptive title in the page head.", "Aggiungi un titolo descrittivo nella parte iniziale del documento HTML."],
    snippet("html", "<title>Sourdough Bread | Example Bakery</title>")),
  "title-long": advice(
    ["Long page titles", "Titoli di pagina lunghi"], ["No unusually long titles detected", "Nessun titolo particolarmente lungo rilevato"],
    ["Long titles can be shortened or rewritten in search displays.", "Nei risultati di ricerca, un titolo lungo può essere tagliato o riscritto."],
    ["Put the page topic first and remove redundant wording.", "Metti l'argomento della pagina all'inizio e taglia le parole superflue."]),
  "title-short": advice(
    ["Short page titles", "Titoli di pagina brevi"], ["No unusually short titles detected", "Nessun titolo particolarmente breve rilevato"],
    ["A very short title may leave the topic ambiguous.", "Un titolo molto breve può lasciare poco chiaro l'argomento della pagina."],
    ["Name the specific topic, product or service on each page.", "Nomina l'argomento, il prodotto o il servizio specifico della pagina."]),
  "title-duplicate": advice(
    ["Same title on several pages", "Stesso titolo su più pagine"], ["No duplicate titles detected", "Nessun titolo duplicato rilevato"],
    ["Distinct titles help people recognize the right result.", "Titoli diversi aiutano chi cerca a riconoscere il risultato giusto."],
    ["Give each distinct page a title that describes its own purpose.", "Dai a ogni pagina un titolo che spieghi cosa ci si trova."]),
  "description-missing": advice(
    ["Page description missing", "Manca la descrizione della pagina"], ["Page descriptions present", "Descrizioni delle pagine presenti"],
    ["Search engines sometimes use the page description as the text under the result.", "I motori possono usare la descrizione come testo sotto il risultato."],
    ["Write a concise, accurate meta description for the page.", "Scrivi una breve descrizione che riassuma davvero la pagina."],
    snippet("html", '<meta name="description" content="Fresh sourdough and pastries baked every morning at Example Bakery. Find our opening hours and bread menu.">')),
  "description-length": advice(
    ["Description may be too short or long", "Descrizione molto breve o lunga"], ["No unusual description lengths detected", "Nessuna descrizione troppo breve o lunga rilevata"],
    ["A short description may omit the point and a long one may be cut off.", "Una descrizione breve può lasciare fuori l'essenziale. Una lunga può essere tagliata."],
    ["Put the most useful detail first and aim for a concise, complete summary.", "Metti il dettaglio più utile all'inizio e riassumi la pagina in modo breve e completo."]),
  "description-duplicate": advice(
    ["Same description on several pages", "Stessa descrizione su più pagine"], ["No duplicate descriptions detected", "Nessuna descrizione duplicata rilevata"],
    ["Repeated descriptions give people little help choosing among pages.", "Descrizioni identiche aiutano poco a scegliere tra le pagine."],
    ["Summarize what is specific to each page.", "Riassumi ciò che rende ogni pagina diversa dalle altre."]),
  "canonical-missing": advice(
    ["Preferred page URL undeclared", "Indirizzo preferito della pagina non dichiarato"], ["Preferred page URLs declared", "Indirizzi preferiti delle pagine dichiarati"],
    ["A canonical link helps search engines choose among equivalent URLs.", "Il link canonical aiuta i motori a scegliere tra indirizzi equivalenti."],
    ["Declare the final preferred URL in a canonical link.", "Indica l'indirizzo definitivo nel link canonical."],
    snippet("html", '<link rel="canonical" href="https://example.com/menu">')),
  "canonical-foreign": advice(
    ["Canonical URL points to another origin", "L'indirizzo preferito punta a un altro sito"], ["Preferred URLs point to this site", "Gli indirizzi preferiti puntano a questo sito"],
    ["Search engines may choose the version at the other address.", "I motori possono scegliere di mostrare la versione all'altro indirizzo."],
    ["If the page belongs in this site's search results, select its final public URL.", "Se vuoi che la pagina compaia nei risultati con questo sito, indica il suo indirizzo pubblico definitivo."]),
  "canonical-target-error": advice(
    ["Preferred URL returns an error", "L'indirizzo preferito restituisce un errore"], ["Checked preferred URLs return 200", "Gli indirizzi preferiti verificati si aprono"],
    ["A broken preferred URL makes it harder for engines to choose a working version.", "Un indirizzo preferito che non funziona complica la scelta di una versione valida."],
    ["Use an equivalent and reachable page as the canonical URL.", "Indica come preferita una pagina equivalente che si apre correttamente."]),
  "canonical-target-noindex": advice(
    ["Preferred URL asks to stay out of search", "L'indirizzo preferito è escluso dalla ricerca"], ["No indexing exclusions on checked preferred alternatives", "Nessuna esclusione sulle alternative preferite verificate"],
    ["The preferred URL gives conflicting instructions about inclusion in search.", "L'indirizzo preferito dà istruzioni in conflitto sulla presenza nei risultati."],
    ["Choose an equivalent URL eligible for search or remove the unintended noindex directive.", "Scegli un indirizzo equivalente che possa comparire oppure togli noindex se era involontario."]),
  "canonical-target-redirect": advice(
    ["Preferred URL redirects", "L'indirizzo preferito reindirizza"], ["Checked preferred URLs go directly to the page", "Gli indirizzi preferiti verificati portano direttamente alla pagina"],
    ["The canonical link is clearer when it points directly at the chosen page.", "Il link canonical è più chiaro quando punta direttamente alla pagina scelta."],
    ["Replace the canonical URL with the final destination.", "Sostituisci l'indirizzo nel link canonical con quello definitivo."]),
  "canonical-target-unverified": advice(
    ["Preferred URL could not be verified", "Impossibile verificare l'indirizzo preferito"], ["Preferred URLs responded to the audit", "Gli indirizzi preferiti hanno risposto al controllo"],
    ["The audit did not get a response from the target.", "L'indirizzo indicato non ha risposto al controllo."],
    ["Check whether the preferred URL opens and retry from a connection that can reach it.", "Controlla se l'indirizzo preferito si apre e riprova da una connessione che possa raggiungerlo."]),
  "canonical-invalid": advice(
    ["Invalid preferred URL", "Indirizzo preferito non valido"], ["Declared preferred URLs are valid", "Gli indirizzi preferiti dichiarati sono validi"],
    ["Search engines may ignore an invalid canonical link.", "I motori possono ignorare un link canonical non valido."],
    ["Use a valid HTTP or HTTPS page address in the canonical link.", "Usa un indirizzo HTTP o HTTPS valido nel link canonical."]),
  "viewport-missing": advice(
    ["Phone viewport setting missing", "Manca l'impostazione per gli schermi dei telefoni"], ["Phone viewport setting present", "Impostazione per gli schermi dei telefoni presente"],
    ["A phone browser may render the page at desktop width and shrink it.", "Il browser del telefono può ridurre una pagina pensata per uno schermo grande."],
    ["Add the viewport setting and check the page on a phone.", "Aggiungi l'impostazione e controlla la pagina su un telefono."],
    snippet("html", '<meta name="viewport" content="width=device-width, initial-scale=1">')),
  "hreflang-canonical-conflict": advice(
    ["Canonical points to another language", "Il canonical porta a un'altra lingua"], ["Canonicals stay within each language", "I canonical restano nella stessa lingua"],
    ["The canonical link says this translation is a copy of another language, so search engines may leave it out.", "Il link canonical dice che questa traduzione è la copia di un'altra lingua, quindi i motori di ricerca potrebbero escluderla."],
    ["Point each language version's canonical at itself and keep the other languages in the hreflang links.", "Fai puntare il canonical di ogni versione a se stessa e lascia le altre lingue nei link hreflang."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-invalid-code": advice(
    ["Unsupported language code", "Codice lingua non supportato"], ["Language codes are valid", "I codici lingua sono validi"],
    ["Google ignores language or country codes outside the ISO lists, such as en-UK.", "Google ignora i codici di lingua o Paese fuori dagli elenchi ISO, per esempio en-UK."],
    ["Use a two-letter language code, optionally followed by a two-letter country code, or x-default.", "Usa un codice lingua di due lettere, seguito se serve dal codice Paese di due lettere, oppure x-default."], { ...snippet("html", '<link rel="alternate" hreflang="en-GB" href="https://example.com/uk/">'), learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-invalid-url": advice(
    ["Incomplete language link", "Link a un'altra lingua incompleto"], ["Language links use full addresses", "I link alle altre lingue usano indirizzi completi"],
    ["Google asks for complete addresses in hreflang links, including https.", "Google chiede indirizzi completi nei link hreflang, https compreso."],
    ["Write the whole address, starting with https://.", "Scrivi l'indirizzo intero, a partire da https://."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-conflict": advice(
    ["One language, several addresses", "Una lingua, più indirizzi"], ["One address per language", "Un solo indirizzo per lingua"],
    ["Two addresses for the same language leave search engines to guess which page to show.", "Con due indirizzi per la stessa lingua i motori di ricerca devono indovinare quale pagina mostrare."],
    ["Keep one address for each hreflang value, and check that the head, the sitemap and the HTTP headers agree.", "Lascia un solo indirizzo per ogni valore hreflang e controlla che pagina, sitemap e intestazioni HTTP dicano la stessa cosa."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-self-missing": advice(
    ["Page missing from its own language list", "La pagina manca dal suo elenco di lingue"], ["Pages list themselves among the languages", "Le pagine compaiono nel proprio elenco di lingue"],
    ["Google asks every version to list itself along with the others.", "Google chiede che ogni versione elenchi anche se stessa insieme alle altre."],
    ["Add an hreflang link to the page's own address, and use the same list on every version.", "Aggiungi un link hreflang all'indirizzo della pagina stessa e usa lo stesso elenco in tutte le versioni."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-no-return": advice(
    ["Language version without a link back", "Versione in un'altra lingua senza link di ritorno"], ["Checked language versions link back", "Le versioni in altre lingue controllate rimandano indietro"],
    ["When two versions do not point to each other, Google ignores the link between them.", "Se due versioni non rimandano l'una all'altra, Google ignora il collegamento."],
    ["Add this page to the hreflang links of the versions listed.", "Aggiungi questa pagina ai link hreflang delle versioni indicate."], { effort: "medium", learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-target-error": advice(
    ["Language link to a broken page", "Link a una versione che non si apre"], ["Checked language versions open", "Le versioni in altre lingue controllate si aprono"],
    ["Search engines cannot offer a version that does not open.", "I motori di ricerca non possono proporre una versione che non si apre."],
    ["Restore the page or remove its hreflang link from every version.", "Ripristina la pagina o togli il suo link hreflang da tutte le versioni."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-target-noindex": advice(
    ["Language version excluded from search", "Versione in un'altra lingua esclusa dalla ricerca"], ["Checked language versions can be indexed", "Le versioni in altre lingue controllate sono indicizzabili"],
    ["The page is offered as a language version but asks search engines to leave it out.", "La pagina è proposta come versione in un'altra lingua, ma chiede ai motori di ricerca di escluderla."],
    ["Remove noindex if the version should be found, otherwise remove its hreflang link.", "Togli noindex se la versione deve comparire, altrimenti togli il suo link hreflang."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-target-redirect": advice(
    ["Language link that redirects", "Link a un'altra lingua che reindirizza"], ["Language links go directly to the page", "I link alle altre lingue portano direttamente alla pagina"],
    ["Language links are clearer when they point at the final address.", "I link alle altre lingue sono più chiari se puntano all'indirizzo definitivo."],
    ["Replace the link with the final address.", "Sostituisci il link con l'indirizzo definitivo."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-lang-mismatch": advice(
    ["Two different languages declared", "Due lingue diverse dichiarate"], ["Declared languages agree", "Le lingue dichiarate coincidono"],
    ["A wrong lang makes screen readers mispronounce the text, and often comes from a template copied between languages.", "Un lang sbagliato fa pronunciare male il testo ai lettori di schermo e spesso viene da un modello copiato tra le lingue."],
    ["Set lang on the html element, or the hreflang value, to the language of the text.", "Correggi lang nell'elemento html, o il valore hreflang, con la lingua del testo."], { learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "hreflang-missing": advice(
    ["Languages not linked to each other", "Lingue non collegate tra loro"], ["Language versions are declared", "Le versioni in altre lingue sono dichiarate"],
    ["If the pages are translations, hreflang helps Google show each person the right language.", "Se le pagine sono traduzioni, hreflang aiuta Google a mostrare a ognuno la lingua giusta."],
    ["Add hreflang links between translations of the same page. Ignore this if the pages are not translations.", "Aggiungi i link hreflang tra le traduzioni della stessa pagina. Se le pagine non sono traduzioni, ignora questo punto."], { effort: "medium", learnMore: "https://developers.google.com/search/docs/specialty/international/localized-versions" }),
  "lang-missing": advice(
    ["Page language not declared", "Lingua della pagina non dichiarata"], ["Page language declared", "Lingua della pagina dichiarata"],
    ["A language declaration helps screen readers pronounce the page correctly.", "Indicare la lingua aiuta i lettori di schermo a pronunciare il testo correttamente."],
    ["Set lang on the html element to the language your page uses.", "Indica nell'elemento html la lingua usata nella pagina, per esempio lang=\"it\"."]),
  "og-image-missing": advice(
    ["Social preview image missing", "Manca l'immagine di anteprima per la condivisione"], ["Social preview image declared", "Immagine di anteprima dichiarata"],
    ["Shared links may appear without an image.", "I link condivisi possono apparire senza immagine."],
    ["Add a public image URL to og:image.", "Aggiungi a og:image l'indirizzo pubblico di un'immagine."],
    snippet("html", '<meta property="og:image" content="https://example.com/preview.jpg">')),
  "og-image-relative": advice(
    ["Social preview image uses a relative URL", "L'immagine di anteprima usa un indirizzo relativo"], ["Social preview image URLs are absolute", "Le immagini di anteprima usano indirizzi completi"],
    ["Some sharing services need a full URL to load the image.", "Alcuni servizi hanno bisogno dell'indirizzo completo per caricare l'immagine."],
    ["Include the protocol and domain in og:image.", "Inserisci in og:image l'indirizzo completo di protocollo e dominio."]),
  "h1-missing": advice(
    ["Main heading missing", "Manca il titolo principale"], ["Main headings present", "Titoli principali presenti"],
    ["A main heading helps readers understand the topic of the page.", "Il titolo principale aiuta a capire di cosa parla la pagina."],
    ["Mark the visible page title as the H1 heading.", "Usa H1 per il titolo principale visibile nella pagina."]),
  "h1-multiple": advice(
    ["Several main headings", "Più titoli principali sulla stessa pagina"], ["No repeated main headings", "Nessuna pagina con più titoli principali"],
    ["A single top heading makes the page's hierarchy easier to follow.", "Un solo titolo principale rende più facile seguire la struttura della pagina."],
    ["Use H1 for the main topic and H2 for its major sections.", "Usa H1 per il tema principale e H2 per le sezioni della pagina."]),
  "heading-skip": advice(
    ["Skipped heading levels", "Salti nei livelli dei titoli"], ["Heading levels progress in order", "I livelli dei titoli seguono un ordine"],
    ["Readers who navigate by headings can lose track of which section contains which topic.", "Chi naviga usando i titoli può perdere il filo tra una sezione e le sue sottosezioni."],
    ["Use H3 for a subsection immediately under H2 and control text size with CSS.", "Usa H3 per una sottosezione di H2 e regola la dimensione del testo con il CSS."]),
  "img-alt-missing": advice(
    ["Images missing an alt attribute", "Immagini senza attributo alt"], ["Images have alt attributes", "Le immagini hanno un attributo alt"],
    ["Alternative text communicates the image's purpose to screen-reader users and search engines.", "Il testo alternativo spiega il senso dell'immagine a chi usa un lettore di schermo e ai motori di ricerca."],
    ["Describe meaningful images briefly and set alt=\"\" on purely decorative images.", "Descrivi brevemente le immagini informative e usa alt=\"\" per quelle decorative."],
    snippet("html", '<img src="/bread.jpg" alt="Sliced sourdough loaf">')),
  "thin-content": advice(
    ["Very little page text", "Poco testo nella pagina"], ["No pages meet the short-text threshold", "Nessuna pagina con pochissimo testo rilevata"],
    ["Short pages may lack details visitors need or passages that answer engines can cite.", "Una pagina breve può lasciare fuori informazioni utili a chi legge o da citare in una risposta."],
    ["Add details that help visitors make a decision where the page calls for them.", "Aggiungi dettagli che aiutino chi legge a decidere, dove servono davvero."], { effort: "medium" }),
  "jsonld-invalid": advice(
    ["Structured data does not parse", "Dati strutturati illeggibili"], ["No syntax errors detected in structured data", "Nessun errore di sintassi rilevato nei dati strutturati"],
    ["Engines can ignore a block of JSON-LD that they cannot parse.", "I motori possono ignorare un blocco di dati strutturati che non riescono a leggere."],
    ["Correct the syntax in the indicated JSON-LD block and validate it again.", "Correggi la sintassi nel blocco JSON-LD segnalato e ripeti il controllo."]),
  "html-heavy": advice(
    ["Large HTML documents", "Documenti HTML pesanti"], ["HTML stays below 500 KB", "HTML sotto i 500 KB"],
    ["A large initial document takes longer to transfer and parse.", "Un documento iniziale pesante richiede più tempo per essere scaricato e letto dal browser."],
    ["Check for repeated markup, inline images and oversized data embedded in the page.", "Cerca codice ripetuto, immagini incorporate e blocchi di dati troppo grandi nella pagina."], { effort: "medium" }),
  "pagespeed-poor": advice(
    ["Low mobile PageSpeed score", "Punteggio PageSpeed basso su telefono"], ["Mobile PageSpeed is at least 50", "PageSpeed su telefono è almeno 50"],
    ["The mobile lab test found substantial load or interaction costs.", "Il test su telefono ha rilevato attese importanti nel caricamento o nelle interazioni."],
    ["Start with the largest opportunities in PageSpeed Insights and run the test again.", "Parti dagli interventi più importanti in PageSpeed Insights e ripeti il test."], { effort: "large" }),
  "pagespeed-average": advice(
    ["Mobile PageSpeed has room to improve", "PageSpeed su telefono può migliorare"], ["Mobile PageSpeed is at least 80", "PageSpeed su telefono è almeno 80"],
    ["The mobile lab test has room to improve.", "Il test su telefono indica che c'è margine per velocizzare la pagina."],
    ["Inspect what delays the main content or keeps the browser busy.", "Verifica cosa ritarda il contenuto principale o tiene occupato il browser."], { effort: "medium" }),
  "self-rating": advice(
    ["Business rates itself in structured data", "Valutazioni della propria attività nei dati strutturati"], ["No self-reviews detected in business markup", "Nessuna recensione della propria attività rilevata nei dati strutturati"],
    ["Google excludes self-serving business reviews from review stars.", "Google esclude le recensioni della propria attività dal risultato con le stelline."],
    ["Remove the review markup from your own organization if it was added for review stars.", "Togli i dati strutturati delle recensioni della tua attività se li avevi aggiunti per ottenere le stelline."]),
  "ai-bot-blocked": advice(
    ["AI search crawler blocked site-wide", "Accesso al sito bloccato per un motore di risposta"], ["No site-wide AI search block", "Nessun blocco generale per il motore di risposta"],
    ["This search crawler is disallowed from retrieving the site under its robots.txt group.", "Le regole di robots.txt impediscono a questo motore di leggere il sito."],
    ["Allow the public pages you want available to this search crawler in robots.txt. Review training rules separately.", "Consenti in robots.txt l'accesso alle pagine pubbliche che vuoi rendere disponibili a questo motore. Controlla a parte le regole per l'addestramento."]),
  "ai-training-blocked": advice(
    ["AI training crawler blocked", "Accesso bloccato al sistema di addestramento AI"], ["No site-wide AI training block", "Nessun blocco generale per l'addestramento AI"],
    ["This group controls training access and carries no search penalty in this audit.", "Questa regola riguarda l'addestramento e non incide sul punteggio."],
    ["Keep this rule if it matches your policy for training access.", "Tieni questa regola se rispecchia la tua scelta sull'uso dei contenuti per l'addestramento."]),
  "js-rendered-content": advice(
    ["Most content may be loaded by JavaScript", "Gran parte del contenuto potrebbe caricarsi con JavaScript"], ["No likely JavaScript-only pages detected", "Nessuna pagina rilevata con contenuto apparentemente solo in JavaScript"],
    ["A crawler that reads the initial HTML may receive very little text.", "Un motore che legge il documento iniziale potrebbe ricevere pochissimo testo."],
    ["Include important text and links in the HTML returned by the server.", "Includi il testo e i link importanti nell'HTML che il server invia subito."], { effort: "large" }),
  "nosnippet": advice(
    ["Text preview restricted", "Anteprima testuale limitata"], ["No substantial Google text preview restriction detected", "Nessuna limitazione rilevante delle anteprime testuali di Google"],
    ["Google's text preview controls also apply to how content can be shown in its AI features.", "Le regole delle anteprime testuali di Google valgono anche per come può mostrare i contenuti nelle sue funzioni AI."],
    ["Review robots metadata, X-Robots-Tag and data-nosnippet. Keep restrictions on sections you intentionally want excluded.", "Controlla le regole robots della pagina, l'intestazione X-Robots-Tag e data-nosnippet. Mantieni le limitazioni sulle parti che vuoi escludere."]),
  "jsonld-missing-home": advice(
    ["No structured data on the home page", "Mancano i dati strutturati sulla home"], ["Home page contains structured data", "La home contiene dati strutturati"],
    ["Structured data can describe the organization behind the site.", "I dati strutturati possono descrivere l'organizzazione che gestisce il sito."],
    ["Describe the organization or business with JSON-LD and match the information visible on the site.", "Descrivi l'organizzazione o l'attività con JSON-LD usando le stesse informazioni presenti sul sito."],
    snippet("html", '<script type="application/ld+json">\n{"@context":"https://schema.org","@type":"Organization","@id":"https://example.com/#organization","name":"Example Bakery","url":"https://example.com/"}\n</script>')),
  "entity-split": advice(
    ["Organization may be split across identifiers", "L'organizzazione potrebbe avere più identificatori"], ["No conflicting business identifiers detected", "Nessun identificatore dell'attività in conflitto"],
    ["Different identifiers can make repeated descriptions look like separate organizations.", "Identificatori diversi possono far sembrare che più descrizioni della stessa attività riguardino organizzazioni distinte."],
    ["Use the same @id whenever you describe the same organization.", "Riusa lo stesso @id ogni volta che descrivi la stessa organizzazione."]),
  "same-as-missing": advice(
    ["Official profiles not linked in structured data", "Profili ufficiali non collegati nei dati strutturati"], ["Official profile links detected in structured data", "Link a profili ufficiali rilevati nei dati strutturati"],
    ["Profile links can help identify the organization across sites.", "I link ai profili possono aiutare a riconoscere la stessa organizzazione su siti diversi."],
    ["Add links to genuine official profiles in the sameAs field.", "Aggiungi nel campo sameAs i link ai tuoi profili ufficiali."]),
  "no-question-headings": advice(
    ["No headings phrased as questions", "Nessun titolo formulato come domanda"], ["Question headings detected", "Titoli formulati come domande rilevati"],
    ["Question headings can help readers find answers to common queries.", "I titoli formulati come domande aiutano a trovare le risposte ai dubbi più comuni."],
    ["Use real customer questions as section headings where the page answers them.", "Usa come titoli le domande che ti fanno davvero i clienti, dove la pagina risponde."]),
  "no-answer-blocks": advice(
    ["No short standalone answers detected", "Nessuna risposta breve e autonoma rilevata"], ["Short answer paragraphs detected", "Paragrafi brevi di risposta rilevati"],
    ["A self-contained opening paragraph can answer a question even when read in isolation.", "Un paragrafo iniziale autonomo può rispondere a una domanda anche se letto da solo."],
    ["Open a relevant section with a direct answer, then give details or examples. Treat 40 to 60 words as a guide.", "Apri una sezione adatta con una risposta diretta, poi aggiungi dettagli o esempi. Considera le 40-60 parole come una guida."], { effort: "medium" }),
  "no-structured-content": advice(
    ["No content lists or tables detected", "Nessun elenco o tabella rilevato nei contenuti"], ["Lists or tables detected where checked", "Elenchi o tabelle rilevati nei contenuti verificati"],
    ["Lists and tables make steps, options and comparisons easier to scan.", "Elenchi e tabelle rendono più facili da leggere passaggi, opzioni e confronti."],
    ["Use an HTML list for steps or options, or a table for data that readers need to compare.", "Usa un elenco HTML per passaggi o opzioni e una tabella per i dati da confrontare."]),
  "no-dates": advice(
    ["No content dates detected", "Nessuna data rilevata nei contenuti"], ["Content dates detected", "Date rilevate nei contenuti"],
    ["Publication or update dates help readers judge how current an article or guide is.", "Le date di pubblicazione o aggiornamento aiutano a capire quanto un articolo o una guida siano attuali."],
    ["Show an accurate date on time-sensitive content and include it in a time element or relevant structured data.", "Mostra una data reale sui contenuti che cambiano nel tempo e inseriscila in un elemento time o nei dati strutturati."],
    snippet("html", '<time datetime="2026-01-15">January 15, 2026</time>')),
  "no-author": advice(
    ["Article author not identified", "Autore dell'articolo non indicato"], ["Author attribution detected on articles", "Autori indicati negli articoli verificati"],
    ["Attribution lets readers see who is responsible for a piece of content.", "Indicare l'autore aiuta chi legge a capire chi è responsabile del contenuto."],
    ["Show the real author in a byline and include the name in the article's JSON-LD where available.", "Mostra il nome del vero autore nell'articolo e includilo nei dati strutturati, se presenti."]),
  "citation-url-invalid": advice(
    ["Invalid quotation source address", "Indirizzo della fonte di una citazione non valido"], ["Declared quotation addresses are valid URLs", "Le fonti dichiarate hanno indirizzi validi"],
    ["The source address on a quotation is intended to identify where the quoted text comes from.", "L'indirizzo associato a una citazione serve a indicare da dove proviene il testo."],
    ["Use an HTTP or HTTPS address in the cite attribute and give readers a visible link to the source.", "Usa un indirizzo HTTP o HTTPS nell'attributo cite e aggiungi un link visibile alla fonte."],
    snippet("html", '<blockquote cite="https://example.com/guide"><p>Let the dough rest overnight.</p></blockquote>')),
  "llms-txt-missing": advice(
    ["Optional llms.txt guide missing", "Guida facoltativa llms.txt assente"], ["llms.txt guide found", "Guida llms.txt trovata"],
    ["This optional file can provide a curated list of links. Its effect on visibility is unconfirmed.", "Il file può raccogliere una selezione di link utili. Il suo effetto sulla visibilità resta da confermare."],
    ["If useful, publish a short plain-text guide with links to the site's most helpful pages.", "Se ti serve, pubblica una breve guida di testo con i link alle pagine più utili del sito."],
    snippet("text", "# Example Bakery\n\n> Bread and pastries baked daily.\n\n- [Menu](https://example.com/menu)")),
  "phone-mismatch": advice(
    ["Phone numbers differ between links and structured data", "Numeri di telefono diversi tra link e dati strutturati"], ["Clickable and structured phone numbers match", "I numeri cliccabili coincidono con quelli dei dati strutturati"],
    ["Conflicting phone numbers can send visitors to the wrong contact.", "Numeri in conflitto possono portare chi visita al recapito sbagliato."],
    ["Use the same current numbers in clickable links, visible contact details and structured data.", "Usa gli stessi numeri aggiornati nei link cliccabili, nei recapiti visibili e nei dati strutturati."]),
  "no-click-to-call": advice(
    ["No clickable phone or WhatsApp contact", "Nessun contatto cliccabile per telefono o WhatsApp"], ["Clickable phone or WhatsApp contact found", "Contatto cliccabile per telefono o WhatsApp trovato"],
    ["A clickable contact saves visitors from copying a number on their phone.", "Un contatto cliccabile evita a chi visita di dover copiare il numero sul telefono."],
    ["Add a tel link or a WhatsApp link where you show contact details.", "Aggiungi un link per chiamare o scrivere su WhatsApp vicino ai recapiti."]),
};

export function getAdvice(key: string, rule: string): Advice {
  const entry = Object.hasOwn(ADVICE, rule) ? ADVICE[rule] : advice(
    [rule, rule], [rule, rule],
    ["See the measured evidence for this rule.", "Consulta i dati rilevati per questo controllo."],
    ["Review the reported location.", "Controlla il punto indicato."]);
  const bot = key.slice(rule.length + 1);
  if (!bot || !["ai-bot-blocked", "page-bot-blocked", "ai-training-blocked", "user-fetch-restricted"].includes(rule)) return entry;
  const withBot = ({ en, it }: Text): Text => ({ en: `${en} (${bot})`, it: `${it} (${bot})` });
  return {
    ...entry,
    title: withBot(entry.title),
    passedTitle: withBot(entry.passedTitle),
    ...(rule === "ai-bot-blocked" && /^[\w-]+$/.test(bot) ? snippet("text", `User-agent: ${bot}\nAllow: /`) : {}),
  };
}
