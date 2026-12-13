// Turns the measurement form into a `geocheck visibility` config and back. Pure: no DOM, no network.

export const EMPTY_FORM = {
  brand: "",
  domain: "",
  aliases: "",
  competitors: "",
  language: "",
  country: "",
  city: "",
  discovery: "",
  brandQuestions: "",
  control: ""
};

/** Kinds in the order they are asked, with the form field that holds them and the prefix of their ids. */
const KINDS = [
  { kind: "discovery", field: "discovery", prefix: "d" },
  { kind: "control", field: "control", prefix: "c" },
  { kind: "brand", field: "brandQuestions", prefix: "b" }
];

/** Non-empty lines, trimmed, without repeats. */
export function lines(text) {
  return [...new Set(String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}

// The form has one question per line: a line break inside a question is shown as this sign.
const BREAK = "\u21b5";
const toLine = (text) => text.trim().replace(/\s*(?:\r\n|\r|\n)\s*/g, ` ${BREAK} `);
const fromLine = (line) => line.replace(new RegExp(`\\s*${BREAK}\\s*`, "g"), "\n");

/** "Name, site.example" -> name and domain. A comma inside a name is kept. */
export function parseCompetitor(line) {
  const at = line.lastIndexOf(",");
  if (at > 0) {
    const tail = line.slice(at + 1).trim();
    if (/^[^\s,]+\.[^\s,]+$/.test(tail)) return { name: line.slice(0, at).trim(), domain: tail };
  }
  return { name: line };
}

/**
 * Builds the config. `base` is the config the form was filled from: what the form
 * does not show (extra domains, competitor aliases, region, time zone, models,
 * question ids) is carried over, so loading a file and running it unchanged
 * measures exactly the same panel.
 */
export function formToConfig(form, base = null) {
  const config = { brand: form.brand.trim(), domain: form.domain.trim() };
  const aliases = lines(form.aliases);
  if (aliases.length) config.aliases = aliases;
  // The other sites of a loaded config belong to its business, not to the next one typed over it.
  if (base?.domains?.length && config.domain === base.domain?.trim()) config.domains = base.domains;

  const known = new Map((base?.competitors || []).map((c) => [c.name, c]));
  const competitors = lines(form.competitors).map((line) => {
    const { name, domain } = parseCompetitor(line);
    const before = known.get(name);
    return {
      name,
      ...(before?.aliases?.length ? { aliases: before.aliases } : {}),
      ...(domain ? { domain } : {}),
      ...(before?.domains?.length ? { domains: before.domains } : {})
    };
  });
  if (competitors.length) config.competitors = competitors;
  if (form.language.trim()) config.language = form.language.trim();

  const location = { ...(base?.location || {}) };
  for (const key of ["country", "city"]) {
    if (form[key].trim()) location[key] = form[key].trim();
    else delete location[key];
  }
  if (Object.keys(location).length) config.location = location;

  // Questions of the loaded config keep their exact text, line breaks included.
  const exact = new Map(textsOf(base).map((text) => [toLine(text), text]));
  const questions = (field) => lines(form[field]).map((line) => exact.get(line) ?? fromLine(line));

  const plain = isPlainPanel(base) && !lines(form.control).length && !lines(form.brandQuestions).length;
  if (plain) {
    config.prompts = questions("discovery");
  } else {
    const ids = new Map(panelOf(base).map((p) => [p.text, p.id]));
    const used = new Set(ids.values());
    const order = new Map(panelOf(base).map((p, i) => [p.text, i]));
    const prompts = KINDS.flatMap(({ kind, field, prefix }) =>
      questions(field).map((text) => {
        let id = ids.get(text);
        for (let n = 1; !id; n++) {
          if (!used.has(`${prefix}${n}`)) id = `${prefix}${n}`;
        }
        used.add(id);
        return { id, text, kind };
      })
    );
    // Questions already in the loaded panel keep its order, new ones follow.
    const rank = (p) => order.get(p.text) ?? order.size;
    config.prompts = prompts.sort((a, b) => rank(a) - rank(b));
  }

  if (base?.panelVersion) config.panelVersion = base.panelVersion;
  if (base?.models && Object.keys(base.models).length) config.models = base.models;
  return config;
}

/** Typed questions of a config, from a config file (`prompts` objects) or a stored run (`panel`). */
function panelOf(config) {
  if (!config) return [];
  if (Array.isArray(config.panel)) return config.panel;
  return (Array.isArray(config.prompts) ? config.prompts : []).filter((p) => p && typeof p === "object");
}

/** Question texts of a config, typed or plain. */
function textsOf(config) {
  const typed = panelOf(config).map((p) => p.text);
  return (typed.length ? typed : config?.prompts ?? []).filter((text) => typeof text === "string");
}

/** A config whose questions are plain strings. They have no kind, and their ids come from the text. */
function isPlainPanel(config) {
  return Boolean(config && Array.isArray(config.prompts) && config.prompts.length && !panelOf(config).length);
}

/** Fills the form from a config file or from the config of a stored run. Throws when it is not one. */
export function configToForm(config) {
  if (!config || typeof config !== "object" || Array.isArray(config) || typeof config.brand !== "string" || !Array.isArray(config.prompts)) {
    throw new Error("not-a-config");
  }
  const text = (v) => (typeof v === "string" ? v : "");
  const join = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join("\n") : "");
  const panel = panelOf(config);
  const ofKind = (kind) => panel.filter((p) => p.kind === kind).map((p) => toLine(text(p.text))).join("\n");
  return {
    ...EMPTY_FORM,
    brand: config.brand,
    domain: text(config.domain),
    aliases: join(config.aliases),
    competitors: (Array.isArray(config.competitors) ? config.competitors : [])
      .filter((c) => c && typeof c.name === "string")
      .map((c) => (c.domain ? `${c.name}, ${c.domain}` : c.name))
      .join("\n"),
    language: text(config.language),
    country: text(config.location?.country),
    city: text(config.location?.city),
    discovery: panel.length ? ofKind("discovery") : join(config.prompts.map((p) => (typeof p === "string" ? toLine(p) : p))),
    control: ofKind("control"),
    brandQuestions: ofKind("brand")
  };
}

/** Questions the form would ask. */
export function questionCount(form) {
  return KINDS.reduce((n, { field }) => n + lines(form[field]).length, 0);
}
