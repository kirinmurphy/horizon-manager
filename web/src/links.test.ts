import { expect, test } from "vitest";
import { linksIn } from "./links.ts";

const kinds = (note: string) => linksIn(note).map((link) => link.kind.name);
const addresses = (note: string) => linksIn(note).map((link) => link.href);

test.each([
  ["https://maps.google.com/?q=office", "Google Maps"],
  ["https://maps.google.co.uk/?q=office", "Google Maps"],
  ["https://www.google.com/maps/place/Office", "Google Maps"],
  ["https://google.com.br/maps?q=office", "Google Maps"],
  ["https://google.de/maps", "Google Maps"],
  ["https://maps.app.goo.gl/abc", "Google Maps"],
  ["https://goo.gl/maps/abc", "Google Maps"],
  ["https://maps.apple.com/?q=office", "Apple Maps"],
  ["https://maps.apple/p/abc", "Apple Maps"],
  ["https://www.youtube.com/watch?v=abc", "YouTube"],
  ["https://m.youtube.com/watch?v=abc", "YouTube"],
  ["https://youtu.be/abc", "YouTube"],
  ["https://www.instagram.com/p/abc", "Instagram"],
  ["HTTPS://WWW.YOUTUBE.COM/watch", "YouTube"],
  ["http://example.com", "Web page"],
])("%s is a link to %s", (address, kind) => {
  expect(kinds(address)).toEqual([kind]);
});

test.each([
  "https://notyoutube.com/watch",
  "https://youtube.com.example.com/watch",
  "https://youtube.com@example.com/watch",
  "https://google.example.com/maps",
  "https://maps.google.example.com",
  "https://www.google.com/search?q=maps",
  "https://google.com/mapsfoo",
  "https://goo.gl/abc",
  "https://notinstagram.com",
  "https://maps.apple.example.com",
])("%s only looks like another site", (address) => {
  expect(kinds(address)).toEqual(["Web page"]);
});

test("only web addresses become links", () => {
  expect(linksIn("javascript:alert(1) data:text/html,hi file:///etc/hosts ftp://example.com www.example.com https:// mailto:kim@example.com")).toEqual([]);
  expect(linksIn("javascript:https://example.com javascript://https://example.com view-source:https://example.com")).toEqual([]);
});

test("an address can follow a label or a dash without a space", () => {
  expect(addresses("Menu:https://example.com/a -https://example.com/b")).toEqual(["https://example.com/a", "https://example.com/b"]);
});

test("punctuation after an address is not part of it", () => {
  expect(addresses("See https://example.com/a. Or https://example.com/b, (https://example.com/c)!")).toEqual([
    "https://example.com/a",
    "https://example.com/b",
    "https://example.com/c",
  ]);
  expect(addresses("https://example.com/page_(one) “https://example.com/two”")).toEqual(["https://example.com/page_(one)", "https://example.com/two"]);
  expect(addresses("(see https://example.com/?a=b.)")).toEqual(["https://example.com/?a=b"]);
});

test("an underscore at the end is part of an address unless it closes emphasis", () => {
  expect(addresses("https://example.com/a_b_ and https://example.com/?token=abc_.")).toEqual(["https://example.com/a_b_", "https://example.com/?token=abc_"]);
  expect(addresses("_https://example.com/a_, __https://example.com/b__")).toEqual(["https://example.com/a", "https://example.com/b"]);
  expect(addresses("_See https://example.com/a_\n_Then_ https://example.com/b_")).toEqual(["https://example.com/a", "https://example.com/b_"]);
});

test("a note full of underscores and addresses is read at once", () => {
  const start = performance.now();
  expect(addresses(`${"_".repeat(2000)} x_ ${"https://example.com ".repeat(140)}`)).toEqual(["https://example.com/"]);
  expect(performance.now() - start).toBeLessThan(300);
});

test("links keep their order, each address once, and show the site they open", () => {
  const links = linksIn("https://youtu.be/a\nhttps://example.com/\nhttps://youtu.be/a\nhttps://bank.example@example.org/x");
  expect(links.map((link) => link.label)).toEqual(["youtu.be/a", "example.com", "example.org/x"]);
});
