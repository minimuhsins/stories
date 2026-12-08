#!/usr/bin/env node
// Checks stories.json before it is published. The app also checks it, but a bad
// file should never reach children's phones, so GitHub refuses to publish if this fails.
// Usage: node scripts/validate.mjs [path-to-stories.json]
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] ?? join(root, 'stories.json');
const allowed = JSON.parse(readFileSync(join(root, 'allowed.json'), 'utf8'));
const SERIES = new Set(allowed.series.map((s) => s.slug));
const VALUES = new Set(allowed.values);
const OLD_SERIES = new Set(SERIES);
const OLD_VALUES = new Set(VALUES);
const TEXT_KEYS = new Set(Object.keys(JSON.parse(readFileSync(join(root, 'text-defaults.json'), 'utf8'))));
// Pictures published next to stories.json: covers/ (hero cards) and images/ (series art and more).
const IMG_PATH = /^(covers|images)\/[A-Za-z0-9_\-/]{1,80}\.(webp|jpg|jpeg|png)$/;
const checkImg = (where, v) => {
  if (typeof v !== 'string' || !IMG_PATH.test(v) || v.includes('..')) return err(`${where} must look like images/name.webp`);
  if (!existsSync(join(root, v))) return err(`${where}: ${v} isn't in the repository`);
  if (statSync(join(root, v)).size > 300 * 1024) warn(`${where}: ${v} is over 300 KB; make it smaller so it loads quickly`);
};
const isStrMax = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);
const isStr = (v, min = 1) => typeof v === 'string' && v.trim().length >= min;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
// A release time must include its time zone, e.g. 2026-12-01T17:00:00+13:00
const ISO_TZ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/;

let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`✗ ${file} is not valid JSON: ${e.message}`);
  process.exit(1);
}

// Series details (app 1.0.4+): changes to built-in series, and new series with a name and a picture.
if (data.seriesInfo !== undefined) {
  if (!data.seriesInfo || typeof data.seriesInfo !== 'object' || Array.isArray(data.seriesInfo)) err('"seriesInfo" must be an object of series slugs');
  else for (const [slug, r] of Object.entries(data.seriesInfo)) {
    const at = `seriesInfo.${slug}`;
    if (!/^[a-z0-9-]{2,30}$/.test(slug)) { err(`${at}: slug must be lowercase letters, numbers and dashes`); continue; }
    if (!r || typeof r !== 'object') { err(`${at} must be an object`); continue; }
    const isNew = !SERIES.has(slug);
    if (isNew && (!isStrMax(r.name, 60) || r.art === undefined)) { err(`${at}: a new series needs "name" and "art"`); continue; }
    for (const [k, max] of [['name', 60], ['place', 60], ['tagline', 160], ['about', 600], ['upcoming', 60]]) if (r[k] !== undefined && !isStrMax(r[k], max)) err(`${at}.${k} must be text up to ${max} characters`);
    if (r.cast !== undefined && (!Array.isArray(r.cast) || r.cast.length > 12 || !r.cast.every((c) => isStrMax(c, 30)))) err(`${at}.cast must list up to 12 names`);
    if (r.art !== undefined) checkImg(`${at}.art`, r.art);
    if (r.title !== undefined) checkImg(`${at}.title`, r.title);
    if (r.bg !== undefined && !/^#[0-9A-Fa-f]{6}$/.test(r.bg)) err(`${at}.bg must be a colour like #E9DCBC`);
    const known = new Set(['name', 'place', 'tagline', 'about', 'cast', 'upcoming', 'art', 'title', 'bg']);
    for (const k of Object.keys(r)) if (!known.has(k)) warn(`${at}: unknown field "${k}" will be ignored by the app`);
    if (isNew) { SERIES.add(slug); warn(`${at} is a new series: only app 1.0.4 and later show it`); }
  }
}

// Topic labels (app 1.0.4+): new wording for built-in topics, and new topics with a label and a line.
if (data.values !== undefined) {
  if (!data.values || typeof data.values !== 'object' || Array.isArray(data.values)) err('"values" must be an object of topic keys');
  else for (const [k, r] of Object.entries(data.values)) {
    const at = `values.${k}`;
    if (!/^[a-z][a-z0-9-]{1,24}$/.test(k)) { err(`${at}: key must be lowercase letters, numbers and dashes`); continue; }
    if (!r || typeof r !== 'object') { err(`${at} must be an object`); continue; }
    if (r.label !== undefined && !isStrMax(r.label, 30)) err(`${at}.label must be text up to 30 characters`);
    if (r.line !== undefined && !isStrMax(r.line, 120)) err(`${at}.line must be text up to 120 characters`);
    if (!VALUES.has(k)) {
      if (!isStrMax(r.label, 30) || !isStrMax(r.line, 120)) { err(`${at}: a new topic needs "label" and "line"`); continue; }
      VALUES.add(k); warn(`${at} is a new topic: only app 1.0.4 and later show it`);
    }
  }
}

// The app's own wording (app 1.0.4+). Keys and built-in wording are in text-defaults.json.
if (data.text !== undefined) {
  if (!data.text || typeof data.text !== 'object' || Array.isArray(data.text)) err('"text" must be an object');
  else for (const [k, v] of Object.entries(data.text)) {
    if (!TEXT_KEYS.has(k)) err(`text.${k} isn't a wording key the app knows (see text-defaults.json)`);
    else if (!isStrMax(v, 400)) err(`text.${k} must be text up to 400 characters`);
  }
}

// Links in the Grown-ups' corner (app 1.0.4+).
if (data.links !== undefined) {
  const L2 = data.links, https = (v) => typeof v === 'string' && v.length <= 200 && /^https:\/\/\S+$/.test(v);
  if (!L2 || typeof L2 !== 'object' || Array.isArray(L2)) err('"links" must be an object');
  else {
    for (const k of ['youtube', 'book']) if (L2[k] !== undefined && !https(L2[k])) err(`links.${k} must be an https:// address`);
    if (L2.email !== undefined && !/^[^\s@]{1,64}@[^\s@]{1,100}\.[a-z]{2,}$/i.test(L2.email)) err('links.email must be an email address');
    if (L2.social !== undefined) {
      if (!L2.social || typeof L2.social !== 'object' || Array.isArray(L2.social)) err('links.social must be an object of name: address');
      else for (const [n, u] of Object.entries(L2.social)) if (!isStrMax(n, 30) || !https(u)) err(`links.social.${n} must be an https:// address`);
    }
  }
}

if (data.schema !== 1) err('"schema" must be 1');
if (!/^\d{4}-\d{2}-\d{2}$/.test(data.updated ?? '')) err('"updated" must be a date like 2026-11-16');
if (!Array.isArray(data.episodes) || data.episodes.length < 10) err('"episodes" must be a list with all episodes (at least 10)');
const eps = Array.isArray(data.episodes) ? data.episodes : [];
const ids = new Set();
const epNums = new Set();

eps.forEach((e, i) => {
  const at = `episode ${i + 1}${e && e.title ? ` ("${e.title}")` : ''}`;
  if (!e || typeof e !== 'object') return err(`${at}: not an object`);
  if (!YT_ID.test(e.id ?? '')) err(`${at}: "id" must be the 11-character YouTube video ID, got "${e.id}"`);
  if (ids.has(e.id)) err(`${at}: id ${e.id} is listed twice`);
  ids.add(e.id);
  if (!SERIES.has(e.series)) err(`${at}: series "${e.series}" isn't in allowed.json (a new series needs an app update)`);
  if (!Number.isInteger(e.ep) || e.ep < 1) err(`${at}: "ep" must be a whole number from 1`);
  const key = `${e.series}#${e.ep}`;
  if (epNums.has(key)) err(`${at}: ${e.series} already has an episode ${e.ep}`);
  epNums.add(key);
  if (!isStr(e.title, 2) || e.title.length > 80) err(`${at}: "title" must be 2–80 characters`);
  if (!isStr(e.summary, 20) || e.summary.length > 400) err(`${at}: "summary" must be 20–400 characters`);
  if (!Array.isArray(e.values) || e.values.length < 1 || e.values.length > 4) err(`${at}: "values" must list 1–4 values`);
  else for (const v of e.values) if (!VALUES.has(v)) err(`${at}: value "${v}" isn't in allowed.json`);
  const g = e.guide;
  if (!g || typeof g !== 'object') err(`${at}: "guide" is missing`);
  else {
    if (g.before !== undefined && !isStr(g.before)) err(`${at}: guide.before must be text`);
    if (!Array.isArray(g.talk) || g.talk.length < 2 || g.talk.length > 5 || !g.talk.every((t) => isStr(t))) err(`${at}: guide.talk must have 2–5 questions`);
    if (!g.activity || !isStr(g.activity.title) || !isStr(g.activity.text, 10)) err(`${at}: guide.activity needs a title and text`);
    if (!isStr(g.remember)) err(`${at}: guide.remember is missing`);
  }
  if (e.release !== undefined) {
    if (!ISO_TZ.test(e.release) || isNaN(new Date(e.release).getTime())) err(`${at}: "release" must look like 2026-12-01T17:00:00+13:00`);
  }
  if (e.cover !== undefined) {
    // A title-free picture for the hero cards, kept in covers/ and published next to stories.json
    if (typeof e.cover !== 'string' || !/^covers\/[A-Za-z0-9_-]+\.(webp|jpg|png)$/.test(e.cover)) err(`${at}: "cover" must look like covers/${e.id}.webp`);
    else if (!existsSync(join(root, e.cover))) err(`${at}: "cover" file ${e.cover} isn't in the covers folder`);
    else if (statSync(join(root, e.cover)).size > 250 * 1024) warn(`${at}: ${e.cover} is over 250 KB; make it smaller so it loads quickly`);
  }
  if (e.review !== undefined && typeof e.review !== 'boolean') err(`${at}: "review" must be true or false`);
  const known = new Set(['id', 'series', 'ep', 'title', 'summary', 'values', 'guide', 'release', 'review', 'thumb', 'cover']);
  for (const k of Object.keys(e)) if (!known.has(k)) warn(`${at}: unknown field "${k}" will be ignored by the app`);
});

// Series: which ones the app shows, in this order
const hidden = new Set();
if (!Array.isArray(data.series)) err('"series" must list every series with "show": true or false');
else {
  const listed = new Set();
  for (const s of data.series) {
    if (!SERIES.has(s?.slug)) { err(`"series" has unknown slug "${s?.slug}" (a new series needs an app update)`); continue; }
    if (listed.has(s.slug)) err(`"series" lists ${s.slug} twice`);
    listed.add(s.slug);
    if (typeof s.show !== 'boolean') err(`"series" ${s.slug}: "show" must be true or false`);
    if (s.show === false) hidden.add(s.slug);
  }
  for (const slug of SERIES) if (!listed.has(slug)) err(`"series" is missing ${slug}; add it with "show": true or false`);
  if (listed.size && hidden.size === listed.size) err('"series" must show at least one series');
}
const visible = (id) => { const e = eps.find((x) => x.id === id); return e && !hidden.has(e.series); };
const checkIds = (where, v, { min = 0, max = 30, mustShow = true } = {}) => {
  if (!Array.isArray(v)) return err(`${where} must be a list of episode ids`);
  if (v.length < min || v.length > max) err(`${where} must have ${min}–${max} episodes`);
  if (new Set(v).size !== v.length) err(`${where} has the same id twice`);
  for (const id of v) {
    if (!ids.has(id)) err(`${where} mentions ${id}, which isn't in "episodes"`);
    else if (mustShow && !visible(id)) err(`${where} mentions ${id}, which is in a hidden series`);
  }
};

// Layout: Home heading, Home sections and Search
const SECTION_TYPES = ['series', 'latest', 'watchNext', 'values', 'list'];
const L = data.layout;
if (!L || typeof L !== 'object') err('"layout" is missing');
else {
  if (!isStr(L.heading) || L.heading.length > 40) err('layout.heading must be 1–40 characters');
  if (!Array.isArray(L.sections) || !L.sections.length || L.sections.length > 12) err('layout.sections must have 1–12 sections');
  else L.sections.forEach((s, i) => {
    const at = `layout.sections[${i + 1}]${s?.title ? ` ("${s.title}")` : ''}`;
    if (!SECTION_TYPES.includes(s?.type)) return err(`${at}: "type" must be one of ${SECTION_TYPES.join(', ')}`);
    if (s.title !== undefined && (!isStr(s.title) || s.title.length > 40)) err(`${at}: "title" must be 1–40 characters`);
    if (s.type === 'list' && !isStr(s.title)) err(`${at}: a "list" section needs a title`);
    if (s.show !== undefined && typeof s.show !== 'boolean') err(`${at}: "show" must be true or false`);
    if (s.type === 'latest' && s.count !== undefined && (!Number.isInteger(s.count) || s.count < 1 || s.count > 20)) err(`${at}: "count" must be 1–20`);
    if (s.type === 'values') {
      if (!Array.isArray(s.values) || !s.values.length || s.values.length > 16) err(`${at}: "values" must list 1–16 values`);
      else for (const v of s.values) if (!VALUES.has(v)) err(`${at}: value "${v}" isn't in allowed.json`);
    }
    if (s.type === 'list') checkIds(at + ' stories', s.stories, { min: 1, max: 20 });
  });
  checkIds('layout.popular', L.popular, { max: 10 });
  if (!Array.isArray(L.searchValues)) err('layout.searchValues must be a list ([] shows every value)');
  else for (const v of L.searchValues) if (!VALUES.has(v)) err(`layout.searchValues: "${v}" isn't in allowed.json`);
}

for (const list of ['featured', 'latest']) {
  const v = data[list];
  if (!Array.isArray(v)) { err(`"${list}" must be a list of episode ids`); continue; }
  if (new Set(v).size !== v.length) err(`"${list}" has the same id twice`);
  for (const id of v) if (!ids.has(id)) err(`"${list}" mentions ${id}, which isn't in "episodes"`);
  if (list === 'featured') for (const id of v) if (ids.has(id) && !visible(id)) err(`"featured" mentions ${id}, which is in a hidden series`);
}
if (Array.isArray(data.featured)) {
  if (data.featured.length < 1 || data.featured.length > 8) err('"featured" (the hero cards) must have 1–8 episodes');
  const now = Date.now();
  for (const id of data.featured) {
    const e = eps.find((x) => x.id === id);
    if (e?.release && new Date(e.release).getTime() > now) warn(`featured ${id} isn't released yet; the hero card will show it as "coming soon"`);
  }
}
for (const e of eps) if (!hidden.has(e.series) && Array.isArray(data.latest) && !data.latest.includes(e.id)) warn(`"${e.title}" (${e.id}) isn't in "latest", so it won't appear in the Latest row`);

// Apps older than 1.0.4 don't know new series or topics. They drop those episodes, and they reject the
// whole list if more than a fifth of it looks unknown, so keep new-only episodes well under that.
{
  const unknownToOld = eps.filter((e) => e && (!OLD_SERIES.has(e.series) || !(e.values || []).some((v) => OLD_VALUES.has(v)))).length;
  if (unknownToOld > eps.length * 0.15) err(`${unknownToOld} of ${eps.length} episodes use new series or only new topics. Apps older than 1.0.4 would reject the whole list above 20%; keep it under 15% until most families have updated.`);
  else if (unknownToOld) warn(`${unknownToOld} episode(s) use new series or only new topics: apps older than 1.0.4 skip them`);
}
for (const w of warnings) console.warn(`! ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`✗ ${e}`);
  console.error(`\n${errors.length} problem(s). Nothing was published.`);
  process.exit(1);
}
console.log(`✓ stories.json is valid: ${eps.length} episodes (${eps.filter((e) => !hidden.has(e.series)).length} shown), ${data.featured.length} hero cards, ${data.layout.sections.length} Home sections.`);
