/**
 * CS-H1 item 3 acceptance tests — invisible / smuggling characters in
 * untrusted log and Inspector text (openspec/changes/cs-h1-response-hardening/
 * design.md §3; same character set as `k8x-kube::sanitize`, UI side).
 *
 * `sanitizeLogText` is UTF-16 based: astral characters (tag characters
 * U+E0000–U+E007F, variation selectors supplement U+E0100–U+E01EF) arrive as
 * surrogate PAIRS and must become exactly ONE U+FFFD — never a lone
 * surrogate. Ordinary astral characters (emoji) are kept.
 */
import { describe, expect, it } from "vitest";
import { sanitizeLogText } from "./text";

const FFFD = "\ufffd";

/** BMP code points the shared policy replaces (besides C0/C1/bidi already covered). */
const BMP_NEUTRALIZED = [
  0x00ad, 0x034f, 0x061c, 0x115f, 0x1160, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2028, 0x2029,
  0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x206a, 0x206b, 0x206c, 0x206d, 0x206e, 0x206f, 0x3164, 0xfe00,
  0xfe0f, 0xfeff, 0xffa0,
];

/** Astral code points the shared policy replaces. */
const ASTRAL_NEUTRALIZED = [0xe0000, 0xe0001, 0xe0020, 0xe0041, 0xe007f, 0xe0100, 0xe01ef];

const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

describe("sanitizeLogText — invisible characters", () => {
  it.each(BMP_NEUTRALIZED.map((cp) => [hex(cp), cp] as const))("replaces %s with U+FFFD", (_name, cp) => {
    expect(sanitizeLogText(`ki${String.fromCodePoint(cp)}ll`)).toBe(`ki${FFFD}ll`);
  });

  it.each(ASTRAL_NEUTRALIZED.map((cp) => [hex(cp), cp] as const))(
    "replaces the surrogate pair of %s with exactly one U+FFFD",
    (_name, cp) => {
      const out = sanitizeLogText(`a${String.fromCodePoint(cp)}b`);
      expect(out).toBe(`a${FFFD}b`);
      expect(/[\ud800-\udfff]/.test(out), "no lone surrogate left").toBe(false);
    },
  );

  it("neutralizes an ASCII-smuggling tag run character by character", () => {
    // "hi" spelled with tag characters, then a cancel tag.
    const smuggled = String.fromCodePoint(0xe0068, 0xe0069, 0xe007f);
    expect(sanitizeLogText(`ok${smuggled}!`)).toBe(`ok${FFFD}${FFFD}${FFFD}!`);
  });

  it("keeps emoji, CJK, accents and neighbouring code points", () => {
    for (const keep of ["🚀", "😀", "日本", "wörld", "\u2027", "\u202f", "\u2070", "\ufe10", "\u{e0080}", "\u{e01f0}"]) {
      expect(sanitizeLogText(`a${keep}b`)).toBe(`a${keep}b`);
    }
  });

  it("does not touch a lone surrogate it did not create (unchanged behaviour)", () => {
    expect(sanitizeLogText("a\ud83db")).toBe("a\ud83db");
  });
});
