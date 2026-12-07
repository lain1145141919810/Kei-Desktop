"use strict";
// Round 26: how an approved spoken reply is cut into TTS segments, shared by voice.js and the
// unit tests. Input is always the host's validated `spokenReply` for a completed turn (stage
// directions, hidden fields and history already removed); nothing here sees model fragments.
//
// Latency: the first segment is the first complete sentence on its own, so the first PCM no
// longer waits for up to 60 characters of merged text. Later sentences are still merged up to
// 60 characters to keep the request count (and the single-worker TTS queue) small.
(function (root) {
    const MAX_SEGMENTS = 64; // PlaybackClock's bound; the host accepts at most 24,000 UTF-16 characters here.
    const MERGE_LIMIT = 60;
    const PIECE_LIMIT = 400;

    function splitLong(text) {
        const pieces = [];
        while (text.length > PIECE_LIMIT) {
            let end = PIECE_LIMIT;
            if (/^[\uDC00-\uDFFF]/u.test(text.slice(end))) end--;
            pieces.push(text.slice(0, end)); text = text.slice(end);
        }
        if (text) pieces.push(text);
        return pieces;
    }

    function segmentSpeech(text) {
        if (typeof text !== "string" || !text.trim()) return [];
        const normalized = text.trim().replace(/\s+/g, " ");
        const parts = Array.from(new Intl.Segmenter(undefined,{granularity:"sentence"}).segment(normalized), s => s.segment);
        const out = [];
        for (const part of parts) {
            const piece = part.trim();
            if (!piece) continue;
            // Segment 0 is never merged; later sentences merge exactly as before Round 26.
            const joiner = /[\x21-\x7e]$/.test(out.at(-1) || "") && /^[a-z0-9]/i.test(piece) ? " " : "";
            // A very short opening (for example 大丈夫。) can finish before
            // the next request. Keep the second real sentence on its own;
            // merging another sentence here caused a measured 574 ms underrun.
            const nextAfterTinyOpening = out.length === 2 && out[0].length <= 6;
            if (out.length > 1 && !nextAfterTinyOpening && out.at(-1).length + joiner.length + piece.length <= MERGE_LIMIT) out[out.length - 1] += joiner + piece;
            else out.push(...splitLong(piece));
        }
        // A tiny opening often finishes before Aqua can render a whole following paragraph.
        // Keep the next breath group small, at a real clause boundary, not a fixed character cut.
        if (out[0]?.length <= 12 && out[1]?.length >= 20) {
            const second = out[1];
            const boundary = /[、，,；;：:。！？!?]\s*/gu;
            const cut = Array.from(second.matchAll(boundary), m => m.index + m[0].length)
                .find(i => i >= 5 && i <= 23 && second.length - i >= 4);
            if (cut && out.length < MAX_SEGMENTS) out.splice(1, 1, second.slice(0, cut), second.slice(cut));
        }
        return out.length <= MAX_SEGMENTS ? out : splitLong(normalized);
    }

    // Per-turn latency ledger: submit -> approved reply -> first TTS request -> first PCM ->
    // first scheduled sound. All values are ms relative to `submittedAt` (performance.now()).
    function latencyRecord({ requestId = null, submittedAt = null, replyAt, approvedAt = replyAt, firstRequestAt = null,
        firstPcmAt = null, firstSoundAt = null, segments = 0, firstSegmentChars = 0, outcome = "pending" }) {
        const rel = value => (Number.isFinite(value) && Number.isFinite(submittedAt) ? Number((value - submittedAt).toFixed(1)) : null);
        return {
            requestId,
            providerWaitMs: rel(replyAt),
            firstApprovedSentenceMs: rel(approvedAt),
            firstTtsRequestMs: rel(firstRequestAt),
            firstPcmMs: rel(firstPcmAt),
            firstSoundMs: rel(firstSoundAt),
            ttsFirstPcmMs: Number.isFinite(firstPcmAt) && Number.isFinite(firstRequestAt) ? Number((firstPcmAt - firstRequestAt).toFixed(1)) : null,
            segments,
            firstSegmentChars,
            outcome,
        };
    }

    const api = Object.freeze({ segmentSpeech, latencyRecord, MAX_SEGMENTS, MERGE_LIMIT });
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.KeiSpeechPlan = api;
})(typeof window === "object" ? window : globalThis);
