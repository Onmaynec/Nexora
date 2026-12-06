"use strict";

const CONTACT_REQUEST_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

class SlidingWindowLimiter {
  constructor() {
    this.entries = new Map();
  }

  consume(key, limit, windowMs, now = Date.now()) {
    const values = (this.entries.get(key) || []).filter((timestamp) => timestamp > now - windowMs);
    if (values.length >= limit) {
      const retryAfter = Math.max(1, Math.ceil((values[0] + windowMs - now) / 1_000));
      this.entries.set(key, values);
      return { ok: false, retryAfter };
    }
    values.push(now);
    this.entries.set(key, values);
    return { ok: true, retryAfter: 0 };
  }

  cleanup(now = Date.now()) {
    for (const [key, values] of this.entries) {
      const active = values.filter((timestamp) => timestamp > now - 60 * 60 * 1_000);
      if (active.length) this.entries.set(key, active); else this.entries.delete(key);
    }
  }
}

function isPendingRequest(item, timestamp = Date.now()) {
  if (item?.status !== "pending") return false;
  const expiry = item.expiresAt ? Date.parse(item.expiresAt) : Date.parse(item.createdAt) + CONTACT_REQUEST_TTL_MS;
  return Number.isFinite(expiry) && expiry > timestamp;
}

module.exports = { SlidingWindowLimiter, CONTACT_REQUEST_TTL_MS, isPendingRequest };
