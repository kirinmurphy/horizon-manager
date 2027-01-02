import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, devices, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import type { Board, Command, Home, ListKind, RunningVersion, TaskDetail } from "../src/api.ts";

export { expect };

const BIN = join(import.meta.dirname, "../../bin");

/** What the service says about its build. What is left out has a fixed value. */
type Build = Partial<RunningVersion>;

/** One running service on its own disposable data directory. */
export class Horizon {
  url = "";
  private readonly root = mkdtempSync(join(tmpdir(), "horizon-e2e-"));
  private readonly clock = join(this.root, "clock");
  private process: ChildProcess | null = null;

  /** `at` fixes the time; without it the real service and clock run. A new `build`
   * counts from the next start, and only with a fixed time. */
  constructor(
    private readonly at?: string,
    public build: Build = {},
  ) {
    if (at) this.setClock(at);
  }

  setClock(at: string) {
    // The service may read the clock at any moment, so it is replaced whole.
    writeFileSync(`${this.clock}.next`, at);
    renameSync(`${this.clock}.next`, this.clock);
  }

  async start() {
    const port = this.url ? new URL(this.url).port : "0";
    const args = ["--data-dir", join(this.root, "store"), "--port", port, "--timezone", "UTC"];
    const { version, commit, mergedAt, development } = this.build;
    const build = Object.entries({ version, commit, "merged-at": mergedAt, development }).flatMap(([name, value]) =>
      value === undefined ? [] : [`--${name}=${value}`],
    );
    const child = this.at
      ? spawn(join(BIN, "clockserver"), [...args, "--clock", this.clock, ...build])
      : spawn(join(BIN, "horizon"), ["serve", ...args]);
    this.process = child;
    this.url = await new Promise<string>((resolve, reject) => {
      let log = "";
      child.stderr.on("data", (chunk: Buffer) => {
        log += chunk.toString();
        const found = /running at (http:\/\/\S+)/.exec(log);
        if (found?.[1]) resolve(found[1]);
      });
      child.on("exit", () => reject(new Error(`Horizon stopped: ${log}`)));
    });
  }

  async stop() {
    const child = this.process;
    this.process = null;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((resolve) => child.on("exit", resolve));
    child.kill();
    await gone;
  }

  async destroy() {
    await this.stop();
    rmSync(this.root, { recursive: true, force: true });
  }

  async get<T>(path: string): Promise<T> {
    return (await (await fetch(this.url + path)).json()) as T;
  }

  board = () => this.get<Board>("/api/board");
  task = (id: string) => this.get<TaskDetail>(`/api/tasks/${id}`);

  /** Sets a scene through the API. Returns the ID of what it is about. */
  async act(command: Command): Promise<string> {
    const response = await fetch(`${this.url}/api/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...command, id: crypto.randomUUID() }),
    });
    const body = (await response.json()) as { subjectId?: string };
    if (!response.ok) throw new Error(JSON.stringify(body));
    return body.subjectId ?? "";
  }

  /** The version of a task, which every change to it names. */
  rev = async (id: string) => (await this.task(id)).task.rev;

  async add(home: Home, ...texts: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const text of texts) ids.push(await this.act({ type: "create", text, home }));
    return ids;
  }

  addNow = (...texts: string[]) => this.add({ kind: "now" }, ...texts);

  /** Creates a topic with tasks, and returns the topic with their IDs. */
  async topic(name: string, list: ListKind, ...texts: string[]) {
    const id = await this.act({ type: "save_topic", name, list });
    const home: Home = { kind: "topic", topicId: id };
    return { id, home, tasks: await this.add(home, ...texts) };
  }
}

async function open(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Horizon", exact: true })).toBeVisible();
  return page;
}

/** Opens Horizon in browsers of their own, and closes them after the test. */
async function openers(
  browser: Browser,
  url: string,
  options: Parameters<Browser["newContext"]>[0],
  use: (openOne: () => Promise<Page>) => Promise<void>,
) {
  const contexts: BrowserContext[] = [];
  await use(async () => {
    const context = await browser.newContext(options);
    contexts.push(context);
    return open(context, url);
  });
  await Promise.all(contexts.map((context) => context.close()));
}

const WEDNESDAY = "2027-03-03T15:00:00Z";

const { defaultBrowserType: _, ...iPhone } = devices["iPhone 15"];

interface Fixtures {
  /** The time the service believes it is, or empty for the real program and
   * clock. Fixed by default, so that no test depends on the day it runs. */
  at: string;
  /** The build that the service reports, with a fixed time only. */
  build: Build;
  horizon: Horizon;
  desktop: () => Promise<Page>;
  phone: () => Promise<Page>;
}

export const test = base.extend<Fixtures, { browser: Browser }>({
  // A click waits for two frames. WebKit draws the first ones of a new browser
  // late, by seconds on a busy computer, and the first test ran out of time.
  browser: [
    async ({ browser }, use) => {
      const page = await browser.newPage();
      await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
      await page.close();
      await use(browser);
    },
    { scope: "worker" },
  ],
  at: [WEDNESDAY, { option: true }],
  build: [{}, { option: true }],
  horizon: async ({ at, build }, use) => {
    const horizon = new Horizon(at || undefined, build);
    await horizon.start();
    await use(horizon);
    await horizon.destroy();
  },
  desktop: async ({ browser, horizon }, use) => {
    await openers(browser, horizon.url, { viewport: { width: 1360, height: 900 } }, use);
  },
  phone: async ({ browser, horizon }, use) => {
    await openers(browser, horizon.url, iPhone, use);
  },
});

/** The list with this name, or the popup of the open topic. */
export function card(page: Page, name: string): Locator {
  return page.getByRole("region", { name, exact: true }).or(page.getByRole("dialog", { name, exact: true }));
}

/** The tab of a list. */
export function tab(page: Page, name: string | RegExp): Locator {
  return page.getByRole("navigation", { name: "Lists", exact: true }).getByRole("button", { name });
}

type Part = "To do" | "Waiting" | "Completed" | "Completed earlier" | "Yearly dates";

/** The rows in one part of a list or topic, in order. */
export function list(page: Page, cardName: string, name: Part): Locator {
  return card(page, cardName).getByRole("list", { name, exact: true }).getByRole("listitem");
}

/** Opens what a topic can do, and presses each of these there in turn. */
export async function topicMenu(page: Page, topic: string, ...path: string[]) {
  await page.getByRole("button", { name: `Actions for ${topic}` }).filter({ visible: true }).first().click();
  for (const name of path) await page.getByRole("dialog").last().getByRole("button", { name, exact: true }).click();
}

/** Opens a task's panel from its row. */
export async function panel(page: Page, task: string): Promise<Locator> {
  // An open topic is over the lists, and can have the name of the task.
  const open = page.getByRole("dialog");
  const top = (await open.count()) > 0 ? open.last() : page;
  await top.getByRole("button", { name: task }).filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Task", exact: true });
  await expect(dialog.getByText("History and permanent changes")).toBeVisible();
  return dialog;
}

/** Opens a task's panel, and presses a button there. */
export async function act(page: Page, task: string, button: string): Promise<Locator> {
  const dialog = await panel(page, task);
  await dialog.getByRole("button", { name: button, exact: true }).click();
  return dialog;
}

/** Moves a task to one of the places its panel lists. */
export async function move(page: Page, task: string, place: string) {
  const dialog = await act(page, task, "Move");
  await dialog.getByRole("option", { name: place }).first().click();
  await expect(dialog).toHaveCount(0);
}

/** Closes a dialog, once a form that was just saved over it has gone. */
export async function close(dialog: Locator) {
  await expect(dialog.getByRole("dialog")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
}

/** Gives a task a level, and closes its panel. */
export async function setLevel(page: Page, task: string, level: "None" | "Priority" | "Urgent") {
  await close(await act(page, task, level));
}

/** What an open panel says happened to its task. */
export async function history(dialog: Locator): Promise<Locator> {
  await dialog.getByText("History and permanent changes").click();
  return dialog.getByRole("list", { name: "History" });
}

/** Types a date into the field that has focus. Chromium goes on to the next part
 * by itself; WebKit waits for an arrow key. */
export async function typeDate(page: Page, month: string, day: string, year: string) {
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  for (const part of [month, day, year]) {
    await page.keyboard.type(part, { delay: 30 });
    if (webkit && part !== year) await page.keyboard.press("ArrowRight");
  }
}

/** One group of the reminders that Next starts with. */
export function reminders(page: Page, group: "Did it come through?" | "Held up"): Locator {
  return card(page, "Next").getByRole("region", { name: group });
}

/** Opens the folded lines of one group of reminders, to show what can be answered. */
export async function openReminders(page: Page, group: Parameters<typeof reminders>[1]) {
  // Browsers give the line of a details element no role to find it by.
  const lines = reminders(page, group).locator("details:not([open]) > summary");
  await expect(lines.first()).toBeVisible();
  while ((await lines.count()) > 0) await lines.first().click();
}

/** Opens a topic from its list. */
export async function openTopic(page: Page, listName: "Next" | "Soon" | "Eventually", topic: string) {
  await tab(page, listName).click();
  await list(page, listName, "To do").getByRole("button", { name: topic, exact: true }).click();
  await expect(card(page, topic)).toBeVisible();
}

/** Closes an open topic, which covers the tabs. */
export async function closeTopic(page: Page, topic: string) {
  await card(page, topic).getByRole("button", { name: "Close" }).click();
  await expect(card(page, topic)).toHaveCount(0);
}

/** The tasks of a list or an open topic that wait for others. */
export async function waiting(page: Page, place: string): Promise<Locator> {
  if (["Next", "Soon", "Eventually"].includes(place)) await tab(page, place).click();
  return list(page, place, "Waiting");
}

/** The handle that a finger drags a task by. Screen readers do not see it. */
export function handle(row: Locator): Locator {
  return row.getByText("⠿");
}

/** Drags with a mouse to a depth of the target, from 0 at its top to 1 at its bottom. */
export async function drag(page: Page, from: Locator, to: Locator, depth: number) {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error("nothing to drag");
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height * depth, { steps: 5 });
  await page.mouse.up();
}
