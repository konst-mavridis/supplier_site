import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatAvailabilityLabel,
  formatPriceRange,
} from "../app/lib/format.ts";
import {
  detectImageMimeFromMagicBytes,
  escapePostgrestSearchTerm,
  hashClientIdentifier,
  isValidSlug,
  isValidUuid,
  parseProductAttributesJson,
  sanitizeRedirectPath,
  validateGuestRequestInput,
  validateProductFields,
  validateSupplierBaseUrl,
} from "../app/lib/validation.ts";

describe("Security & Validation Helpers", () => {
  it("prevents open redirects via protocol-relative, backslash, and external URLs", () => {
    assert.equal(sanitizeRedirectPath("/admin/products"), "/admin/products");
    assert.equal(sanitizeRedirectPath("//evil.example/phish"), "/");
    assert.equal(sanitizeRedirectPath("/\\evil.example"), "/");
    assert.equal(sanitizeRedirectPath("https://evil.example"), "/");
    assert.equal(sanitizeRedirectPath("/admin\r\nSet-Cookie: a=b"), "/");
    assert.equal(sanitizeRedirectPath(null, "/products"), "/products");
  });

  it("validates UUIDs and slugs strictly", () => {
    assert.equal(isValidUuid("550e8400-e29b-41d4-a716-446655440000"), true);
    assert.equal(isValidUuid("../../admin/suppliers"), false);
    assert.equal(isValidUuid(""), false);

    assert.equal(isValidSlug("classic-cotton-hoodie-2026"), true);
    assert.equal(isValidSlug("Invalid_Slug"), false);
    assert.equal(isValidSlug("-leading-hyphen"), false);
  });

  it("enforces HTTPS and strict domain allowlists on Yupoo and FindQC URLs", () => {
    const validYupoo = validateSupplierBaseUrl(
      "https://store123.x.yupoo.com/albums",
      "yupoo"
    );
    assert.equal(validYupoo.ok, true);

    const validFindQc = validateSupplierBaseUrl(
      "https://findqc.com/shop/authorized",
      "findqc"
    );
    assert.equal(validFindQc.ok, true);

    // Reject HTTP, spoofed domains, embedded credentials, and cross-platform mismatch
    assert.equal(
      validateSupplierBaseUrl("http://store.x.yupoo.com", "yupoo").ok,
      false
    );
    assert.equal(
      validateSupplierBaseUrl("https://yupoo.com.attacker.org", "yupoo").ok,
      false
    );
    assert.equal(
      validateSupplierBaseUrl("https://user:pass@store.x.yupoo.com", "yupoo").ok,
      false
    );
    assert.equal(
      validateSupplierBaseUrl("https://store.x.yupoo.com:8443", "yupoo").ok,
      false
    );
    assert.equal(
      validateSupplierBaseUrl("https://store.x.yupoo.com", "findqc").ok,
      false
    );
  });

  it("validates canonical product fields and JSON attributes safely", () => {
    const valid = validateProductFields({
      title: "Merino Wool Crewneck",
      slug: "merino-wool-crewneck",
      brand: "Atelier Nord",
      category: "Knitwear",
      description: "Fine gauge merino wool.",
      status: "published",
      attributesRaw: JSON.stringify({
        Material: "100% Merino Wool",
        Sizes: ["S", "M", "L"],
        weight_gsm: 320,
      }),
    });
    assert.equal(valid.ok, true);

    // Reject nested objects/functions in attributes JSON
    const nested = parseProductAttributesJson(
      JSON.stringify({ nested: { bad: true } })
    );
    assert.equal(nested.ok, false);
  });

  it("validates guest product link requests and blocks honeypot spam", () => {
    const validProductId = "550e8400-e29b-41d4-a716-446655440000";

    const spam = validateGuestRequestInput({
      productId: validProductId,
      requesterName: "Spam Bot",
      contactMethod: "email",
      contactValue: "bot@example.com",
      honeypot: "https://spamsite.invalid",
    });
    assert.equal(spam.ok, false);
    if (!spam.ok) {
      assert.equal(spam.code, "spam_detected");
    }

    const badEmail = validateGuestRequestInput({
      productId: validProductId,
      requesterName: "Alex",
      contactMethod: "email",
      contactValue: "not-an-email",
    });
    assert.equal(badEmail.ok, false);

    const validDiscord = validateGuestRequestInput({
      productId: validProductId,
      requesterName: "Alex Morgan",
      contactMethod: "discord",
      contactValue: "alexmorgan#1234",
      note: "Looking for size L in charcoal",
    });
    assert.equal(validDiscord.ok, true);
  });

  it("verifies image magic bytes and rejects disguised SVG/HTML XSS payloads", () => {
    const pngHeader = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    assert.deepEqual(detectImageMimeFromMagicBytes(pngHeader), {
      mime: "image/png",
      ext: "png",
    });

    const jpegHeader = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    assert.deepEqual(detectImageMimeFromMagicBytes(jpegHeader), {
      mime: "image/jpeg",
      ext: "jpg",
    });

    const svgPayload = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'
    );
    assert.equal(detectImageMimeFromMagicBytes(svgPayload), null);
  });

  it("escapes PostgREST filter metacharacters and hashes client IPs deterministically", () => {
    const escaped = escapePostgrestSearchTerm('hoodie%),status.eq.draft,("x');
    assert.equal(escaped.includes("%"), false);
    assert.equal(escaped.includes(","), false);
    assert.equal(escaped.includes("("), false);

    const h1 = hashClientIdentifier("203.0.113.42", "salt-a");
    const h2 = hashClientIdentifier("203.0.113.42", "salt-a");
    const h3 = hashClientIdentifier("203.0.113.42", "salt-b");
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
    assert.equal(h1.length, 64);
  });

  it("formats anonymized price ranges and availability labels accurately", () => {
    assert.equal(formatPriceRange(180, 240, "CNY"), "CN¥180 – CN¥240");
    assert.equal(formatPriceRange(180, 180, "USD"), "$180");
    assert.equal(formatPriceRange(null, null, "CNY"), "Price upon inquiry");
    assert.equal(formatAvailabilityLabel("available").label, "In Stock");
  });
});
