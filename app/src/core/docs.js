"use strict";
// The user's documents that Kei Desktop reads (works.json, looks.json, fits.json under data/content/user) as entities,
// and back (docs/sdk/STUDIO-CORE.md). One work, one look, one character's fit = one entity; the order of the lists and
// the work Kei shows live in the "project" entity. A work's thumbnail is a cache, never part of an entity.
//
// merge3() is the field-level three-way merge both apps use when a window saves a whole document: only the fields the
// window really changed since the version it had are applied, so a window that has not seen another app's change yet
// cannot undo it by saving.

const DOCS = { works: "work", looks: "look", fits: "fit" };
const NAME_OF = { work: "works", look: "looks", fit: "fits" };
const PROJECT = { kind: "project", id: "kei" };

function fail(code, detail) { return Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail }); }
const isObject = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// Stable JSON: object keys sorted at every level (files diff cleanly, and two equal values compare equal).
function canon(value) {
    if (Array.isArray(value)) return value.map(canon);
    if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => [k, canon(value[k])]));
    return value;
}
const same = (a, b) => JSON.stringify(canon(a ?? null)) === JSON.stringify(canon(b ?? null));
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));

// A document → { items: Map id → data, order: [id], active, thumbs: Map id → thumb }.
function split(name, value) {
    const kind = DOCS[name];
    if (!kind) throw fail("invalid_name", name);
    const items = new Map(), thumbs = new Map(), order = [];
    let active = null;
    const add = (id, data) => {
        if (typeof id !== "string" || !id || id.length > 200) throw fail("invalid_doc", `${name}: an item without an id`);
        if (items.has(id)) throw fail("invalid_doc", `${name}: ${id} twice`);
        items.set(id, data);
        order.push(id);
    };
    if (value === null || value === undefined) return { items, order, active, thumbs };
    if (name === "works") {
        if (!isObject(value) || !Array.isArray(value.items)) throw fail("invalid_doc", "works");
        active = typeof value.active === "string" ? value.active : null;
        for (const w of value.items) {
            if (!isObject(w)) throw fail("invalid_doc", "works: an item is not an object");
            const { thumb, ...data } = w;
            add(w.id, clone(data));
            if (typeof thumb === "string") thumbs.set(w.id, thumb);
        }
    } else if (name === "looks") {
        if (!Array.isArray(value)) throw fail("invalid_doc", "looks");
        for (const l of value) { if (!isObject(l)) throw fail("invalid_doc", "looks: an item is not an object"); add(l.id, clone(l)); }
    } else {
        if (!isObject(value)) throw fail("invalid_doc", "fits");
        for (const [key, fit] of Object.entries(value)) add(key, clone(fit));
    }
    return { items, order, active, thumbs };
}

function join(name, { items, order, active = null, thumbs = new Map() }) {
    const ids = [...order.filter(id => items.has(id)), ...[...items.keys()].filter(id => !order.includes(id))];
    // A work's and a look's id is its entity id (an entity made without an id field still has one in Kei's file).
    const withId = id => ({ ...clone(items.get(id)), id });
    if (name === "works") return { active: active ?? null, items: ids.map(id => thumbs.has(id) ? { ...withId(id), thumb: thumbs.get(id) } : withId(id)) };
    if (name === "looks") return ids.map(withId);
    if (name === "fits") return Object.fromEntries(ids.map(id => [id, clone(items.get(id))]));
    throw fail("invalid_name", name);
}

// Field-level difference of two entity data objects: { set: { field: value }, unset: [field] } (top-level fields).
function fieldDiff(before, after) {
    const set = {}, unset = [];
    for (const [k, v] of Object.entries(after ?? {})) if (!same(v, before?.[k])) set[k] = clone(v);
    for (const k of Object.keys(before ?? {})) if (!(k in (after ?? {}))) unset.push(k);
    return { set, unset };
}
const touched = (before, after) => { const d = fieldDiff(before, after); return [...Object.keys(d.set), ...d.unset]; };

// Three-way merge of a whole document. base: what the writer had; theirs: what it saves; ours: what is current.
function merge3(name, base, theirs, ours) {
    if (!DOCS[name]) return theirs;
    if (base === null || base === undefined || ours === null || ours === undefined) return theirs;
    const B = split(name, base), T = split(name, theirs), O = split(name, ours);
    const items = new Map(O.items);
    for (const id of new Set([...B.items.keys(), ...T.items.keys()])) {
        const b = B.items.get(id), t = T.items.get(id), o = O.items.get(id);
        if (b && !t) { if (o && same(o, b)) items.delete(id); continue; }       // deleted there; kept if changed here since
        if (!b && t) { items.set(id, o ? { ...o, ...fieldDiff(o, t).set } : clone(t)); continue; }  // added there
        if (same(b, t)) continue;                                               // not touched there
        if (!o) continue;                                                        // changed there, deleted here: stays deleted
        const d = fieldDiff(b, t), next = { ...o, ...d.set };
        for (const k of d.unset) delete next[k];
        items.set(id, next);
    }
    const order = same(B.order, T.order) ? O.order : [...T.order, ...O.order.filter(id => !T.order.includes(id))];
    const active = B.active !== T.active ? T.active : O.active;
    const thumbs = new Map(O.thumbs);
    for (const [id, t] of T.thumbs) if (B.thumbs.get(id) !== t) thumbs.set(id, t);
    return join(name, { items, order, active, thumbs });
}

module.exports = { DOCS, NAME_OF, PROJECT, canon, same, clone, split, join, fieldDiff, touched, merge3, fail, isObject };
