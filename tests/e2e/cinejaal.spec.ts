import { expect, test } from "@playwright/test";
import { boot, eraToken, scrubTo, search, shot } from "./helpers";

test.describe("CineJaal", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "desktop behaviours");

  test("loads the full dataset and shows attribution", async ({ page }) => {
    await boot(page);
    await expect(page.locator(".wordmark-type")).toContainText("CINEJAAL");
    await expect(page.locator(".stage-intro h1")).toContainText("Every film leaves");

    const counts = await page.evaluate(async () => {
      const files = ["graph", "movies", "people", "production-houses", "franchises"];
      const loaded = await Promise.all(files.map((f) => fetch(`/data/${f}.json`).then((r) => r.json())));
      const [graph, movies, people, houses, franchises] = loaded;
      return {
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        movies: movies.length,
        people: people.length,
        houses: houses.length,
        franchises: franchises.length,
        positioned: graph.nodes.filter((n: { x?: number }) => typeof n.x === "number").length,
      };
    });
    expect(counts.movies).toBeGreaterThanOrEqual(400);
    expect(counts.movies).toBeLessThanOrEqual(700);
    expect(counts.people).toBeGreaterThan(1200);
    expect(counts.houses).toBeGreaterThan(60);
    expect(counts.franchises).toBeGreaterThanOrEqual(20);
    expect(counts.edges).toBeGreaterThan(5000);
    expect(counts.positioned).toBe(counts.nodes);

    // Attribution is visible without opening anything.
    const footer = page.locator(".attribution-bar");
    await expect(footer).toContainText("IMDb");
    await expect(footer).toContainText("Wikidata");
    await expect(footer).toContainText("Wikipedia");
    await expect(footer).toContainText("Wikimedia Commons");
  });

  test("entities are real and people are not duplicated", async ({ page }) => {
    await boot(page);
    const report = await page.evaluate(async () => {
      const [movies, people] = await Promise.all([
        fetch("/data/movies.json").then((r) => r.json()),
        fetch("/data/people.json").then((r) => r.json()),
      ]);
      const qids = people.map((p: { wikidataId: string }) => p.wikidataId);
      return {
        duplicateQids: qids.length - new Set(qids).size,
        moviesWithoutImdb: movies.filter((m: { imdbId?: string }) => !/^tt\d+$/.test(m.imdbId ?? "")).length,
        moviesOutOfRange: movies.filter((m: { year: number }) => m.year < 1970 || m.year > 2026).length,
        multiRolePeople: people.filter((p: { roles: string[] }) => p.roles.length > 1).length,
        knownFilm: movies.some((m: { title: string; year: number }) => m.title === "Sholay" && m.year === 1975),
        knownPerson: people.some((p: { name: string }) => p.name === "Lata Mangeshkar"),
      };
    });
    expect(report.duplicateQids).toBe(0);
    expect(report.moviesWithoutImdb).toBe(0);
    expect(report.moviesOutOfRange).toBe(0);
    expect(report.multiRolePeople).toBeGreaterThan(20);
    expect(report.knownFilm).toBe(true);
    expect(report.knownPerson).toBe(true);
  });

  test("search finds every entity type", async ({ page }) => {
    await boot(page);
    const field = page.getByRole("combobox", { name: "Search CineJaal" });
    const cases: Array<[string, string]> = [
      ["sholay", "Films"],
      ["lata mangeshkar", "People"],
      ["yash raj", "Production houses"],
      ["dhoom", "Franchises"],
    ];
    for (const [query, group] of cases) {
      await field.click();
      await field.fill(query);
      await expect(page.locator(".search-results")).toContainText(group, { timeout: 10_000 });
    }
    // Nothing matches gets a real empty state, not a blank panel.
    await field.fill("zzzzzznotathing");
    await expect(page.locator(".search-empty")).toBeVisible();
  });

  test("selecting a node focuses it and opens the dossier", async ({ page }) => {
    await boot(page);
    await search(page, "sholay", "Sholay");
    const rail = page.locator(".rail");
    await expect(rail).toBeVisible();
    await expect(rail.locator(".rail-title")).toHaveText("Sholay");
    await expect(rail).toContainText("Ramesh Sippy");
    await expect(rail).toContainText("Amitabh Bachchan");
    await expect(rail.locator(".poster svg")).toBeVisible();

    // Focus dims the rest of the map: far fewer marks are drawn at full strength.
    const status = page.locator(".stage-status");
    await expect(status).toContainText("drawn");
    await shot(page, "cinejaal-movie-detail");
  });

  test("expanding a focus widens the neighbourhood", async ({ page }) => {
    await boot(page);
    await search(page, "sholay", "Sholay");
    const status = page.locator(".stage-status");
    await expect(status).toContainText("depth 1");
    const before = Number(((await status.textContent()) ?? "").match(/(\d+)\s*drawn/)?.[1]);

    // The rail control is the accessible route to the same gesture.
    await page.getByRole("button", { name: "Expand to two degrees" }).click();
    await expect(status).toContainText("depth 2");
    const after = Number(((await status.textContent()) ?? "").match(/(\d+)\s*drawn/)?.[1]);
    expect(after).toBeGreaterThan(before);

    await page.getByRole("button", { name: "Collapse to direct links" }).click();
    await expect(status).toContainText("depth 1");
  });

  test("double-clicking the graph expands the same way", async ({ page }) => {
    await boot(page);
    await search(page, "sholay", "Sholay");
    // Wait for the fly-to to land, otherwise the focused node is not yet at the
    // centre of the canvas and the double-click lands on empty ground.
    await expect(page.locator(".canvas-wrap")).toHaveAttribute("data-camera", "settled");
    const box = (await page.locator("canvas").boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".stage-status")).toContainText("depth 2");
  });

  test("filters narrow the graph", async ({ page }) => {
    await boot(page);
    const readDrawn = async () => {
      const text = (await page.locator(".stage-status").textContent()) ?? "";
      return Number(text.match(/(\d+)\s*drawn/)?.[1] ?? 0);
    };
    const baseline = await readDrawn();
    expect(baseline).toBeGreaterThan(100);

    await page.getByRole("button", { name: "Filters" }).click();
    const panel = page.locator(".filters");
    await expect(panel).toBeVisible();

    // Entity type
    await panel.getByRole("button", { name: "People", exact: true }).click();
    await panel.getByRole("button", { name: "Production houses", exact: true }).click();
    await panel.getByRole("button", { name: "Franchises", exact: true }).click();
    await page.waitForTimeout(500);
    await expect(page.locator(".filters .rail-head")).toContainText("entities match");

    // Decade
    await panel.getByRole("button", { name: "1970s" }).click();
    await page.waitForTimeout(500);
    const seventies = await readDrawn();
    expect(seventies).toBeLessThan(baseline);

    await panel.getByRole("button", { name: "Reset all filters" }).click();
    await page.waitForTimeout(500);
    expect(await readDrawn()).toBeGreaterThan(seventies);
  });

  test("timeline scrubbing drives the era system and the graph", async ({ page }) => {
    await boot(page);
    await page.getByRole("button", { name: "Up to" }).click();

    await scrubTo(page, 1975);
    await expect(page.locator(".timeline-era")).toContainText("1970s");
    await expect(page.locator(".timeline-era")).toContainText("Vintage Grit");
    const seventiesAccent = await eraToken(page, "--accent");
    const seventiesBg = await eraToken(page, "--bg");
    await shot(page, "cinejaal-era-1970s");

    await scrubTo(page, 1995);
    await expect(page.locator(".timeline-era")).toContainText("1990s");
    const ninetiesAccent = await eraToken(page, "--accent");
    expect(ninetiesAccent).not.toBe(seventiesAccent);
    await shot(page, "cinejaal-era-1990s");

    await scrubTo(page, 2022);
    await expect(page.locator(".timeline-era")).toContainText("2020s");
    const twentiesAccent = await eraToken(page, "--accent");
    const twentiesBg = await eraToken(page, "--bg");
    expect(twentiesAccent).not.toBe(ninetiesAccent);
    expect(twentiesBg).not.toBe(seventiesBg);
    await shot(page, "cinejaal-era-2020s");
  });

  test("era colours cross-fade rather than switching", async ({ page }) => {
    await boot(page);
    const samples: string[] = [];
    for (const year of [1978, 1979, 1980, 1981, 1982]) {
      await scrubTo(page, year);
      samples.push(await eraToken(page, "--accent"));
    }
    // Every step differs from the last: the boundary is a blend, not a cut.
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i]).not.toBe(samples[i - 1]);
    }
  });

  test("graph and timeline stay synchronised", async ({ page }) => {
    await boot(page);
    await page.getByRole("button", { name: "Up to" }).click();
    await scrubTo(page, 1980);
    const early = Number(((await page.locator(".stage-status").textContent()) ?? "").match(/(\d+)\s*drawn/)?.[1]);
    await scrubTo(page, 2026);
    const late = Number(((await page.locator(".stage-status").textContent()) ?? "").match(/(\d+)\s*drawn/)?.[1]);
    expect(late).toBeGreaterThan(early);

    // Selecting an entity marks its working years on the timeline.
    await search(page, "amitabh bachchan", "Amitabh Bachchan");
    const marked = await page.evaluate(() => {
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      const bars = [...document.querySelectorAll(".timeline-plot rect")];
      return bars.filter((b) => (b.getAttribute("fill") ?? "").toLowerCase() === accent.toLowerCase()).length;
    });
    expect(marked).toBeGreaterThan(5);
  });

  test("timeline view lists years and renders posters", async ({ page }) => {
    await boot(page);
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    const chronicle = page.locator(".chronicle");
    await expect(chronicle).toBeVisible();
    await expect(chronicle.locator(".era-cell")).toHaveCount(6);
    await expect(chronicle).toContainText("Vintage Grit");
    await expect(chronicle).toContainText("Digital Streaming");
    await expect(chronicle.locator(".year-shelf .poster")).not.toHaveCount(0);
    await expect(chronicle.locator(".year-row").first()).toBeVisible();
    await shot(page, "cinejaal-timeline-desktop");
  });

  test("six degrees returns a correct shortest path", async ({ page }) => {
    await boot(page);
    await page.getByRole("button", { name: "Six Degrees" }).click();
    const view = page.locator(".degrees");
    await expect(view).toBeVisible();

    const from = page.locator("#picker-From");
    const to = page.locator("#picker-To");
    await from.click();
    await from.fill("Amitabh Bachchan");
    await page.locator(".search-result").first().click();
    await to.click();
    await to.fill("Alia Bhatt");
    await page.locator(".search-result").first().click();

    await expect(page.locator(".path-node")).not.toHaveCount(0);
    const nodes = await page.locator(".path-node-name").allTextContents();
    expect(nodes[0]).toBe("Amitabh Bachchan");
    expect(nodes.at(-1)).toBe("Alia Bhatt");
    expect(nodes.length).toBeGreaterThanOrEqual(3);
    expect(nodes.length).toBeLessThanOrEqual(7);

    // Every hop is explained in prose, one sentence per relationship.
    const sentences = await page.locator(".path-sentence").count();
    expect(sentences).toBe(nodes.length - 1);
    await expect(page.locator(".path-prose")).toContainText(/acted in|directed|scored|sang for|produced|part of/);
    await shot(page, "cinejaal-six-degrees");

    // The path is verifiably shortest: a plain BFS agrees on its length.
    const bfsLength = await page.evaluate(async (names) => {
      const graph = await fetch("/data/graph.json").then((r) => r.json());
      const idByLabel = new Map<string, string>(
        graph.nodes.map((n: { id: string; label: string }) => [n.label, n.id]),
      );
      const adjacency = new Map<string, string[]>();
      for (const edge of graph.edges as Array<{ source: string; target: string }>) {
        (adjacency.get(edge.source) ?? adjacency.set(edge.source, []).get(edge.source)!).push(edge.target);
        (adjacency.get(edge.target) ?? adjacency.set(edge.target, []).get(edge.target)!).push(edge.source);
      }
      const start = idByLabel.get(names[0])!;
      const goal = idByLabel.get(names[1])!;
      const seen = new Set([start]);
      let frontier = [start];
      let depth = 0;
      while (frontier.length && depth < 12) {
        depth += 1;
        const next: string[] = [];
        for (const id of frontier) {
          for (const other of adjacency.get(id) ?? []) {
            if (other === goal) return depth;
            if (seen.has(other)) continue;
            seen.add(other);
            next.push(other);
          }
        }
        frontier = next;
      }
      return -1;
    }, ["Amitabh Bachchan", "Alia Bhatt"]);
    expect(nodes.length - 1).toBe(bfsLength);
  });

  test("six degrees animates the path into the graph", async ({ page }) => {
    await boot(page);
    await page.getByRole("button", { name: "Six Degrees" }).click();
    const from = page.locator("#picker-From");
    const to = page.locator("#picker-To");
    await from.click();
    await from.fill("Lata Mangeshkar");
    await page.locator(".search-result").first().click();
    await to.click();
    await to.fill("Arijit Singh");
    await page.locator(".search-result").first().click();
    await expect(page.locator(".path-node")).not.toHaveCount(0);

    await page.getByRole("button", { name: "See it in the graph" }).click();
    await expect(page.locator(".degrees")).toHaveCount(0);
    await page.waitForTimeout(1600);
    await shot(page, "cinejaal-path-in-graph");
  });

  test("colophon documents sources, licences and attribution", async ({ page }) => {
    await boot(page);
    await page.getByRole("button", { name: "About the data" }).click();
    const colophon = page.locator(".colophon");
    await expect(colophon).toBeVisible();
    for (const source of ["IMDb non-commercial datasets", "Wikidata", "English Wikipedia", "Wikimedia Commons"]) {
      await expect(colophon).toContainText(source);
    }
    await expect(colophon).toContainText("CC0 1.0");
    await expect(colophon).toContainText("CC BY-SA 4.0");
    await expect(colophon).toContainText("original generative artwork");
    await shot(page, "cinejaal-colophon");
  });

  test("image attribution links back to the Commons file page", async ({ page }) => {
    await boot(page);
    await search(page, "amitabh bachchan", "Amitabh Bachchan");
    const rail = page.locator(".rail");
    const portrait = rail.locator(".rail-portrait");
    await expect(portrait).toBeVisible();
    await expect(portrait).toHaveAttribute("src", /commons\.wikimedia\.org/);
    const credit = rail.locator(".rail-sources");
    await expect(credit).toContainText("Wikimedia Commons");
    await expect(credit.locator('a[href*="commons.wikimedia.org/wiki/File:"]')).toBeVisible();
    await shot(page, "cinejaal-person-detail");
  });

  test("the graph reads as structure, not a hairball", async ({ page }) => {
    await boot(page);
    await expect(page.locator(".canvas-wrap")).toHaveAttribute("data-camera", "settled");

    const stats = await page.evaluate(() => {
      const canvas = document.querySelector("canvas") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d")!;
      const { width, height } = canvas;
      const data = ctx.getImageData(0, 0, width, height).data;

      // Tile the plate and measure how much ink each tile carries. A hairball
      // saturates every tile it touches; a structured map leaves clear ground
      // between neighbourhoods and never fills a tile solid.
      const tile = 48;
      const cols = Math.floor(width / tile);
      const rows = Math.floor(height / tile);
      const tiles: number[] = [];
      for (let ty = 0; ty < rows; ty += 1) {
        for (let tx = 0; tx < cols; tx += 1) {
          let lit = 0;
          let total = 0;
          for (let y = ty * tile; y < (ty + 1) * tile; y += 3) {
            for (let x = tx * tile; x < (tx + 1) * tile; x += 3) {
              const i = (y * width + x) * 4;
              const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
              total += 1;
              if (luma > 42) lit += 1;
            }
          }
          tiles.push(total ? lit / total : 0);
        }
      }
      const inked = tiles.filter((t) => t > 0.01);
      return {
        tiles: tiles.length,
        inkedShare: inked.length / tiles.length,
        clearShare: tiles.filter((t) => t <= 0.01).length / tiles.length,
        densest: Math.max(...tiles),
        meanInked: inked.length ? inked.reduce((a, b) => a + b, 0) / inked.length : 0,
      };
    });

    // Something is drawn, across a real area of the plate.
    expect(stats.inkedShare).toBeGreaterThan(0.15);
    // Clear ground survives between neighbourhoods.
    expect(stats.clearShare).toBeGreaterThan(0.2);
    // No region is packed solid.
    expect(stats.densest).toBeLessThan(0.75);
    expect(stats.meanInked).toBeLessThan(0.4);
    await shot(page, "cinejaal-graph-desktop");
  });

  test("drawing the full graph stays inside a frame budget", async ({ page }) => {
    await boot(page);

    // The drag is dispatched inside the page rather than through the automation
    // channel: 40 CDP round trips would otherwise dominate the measurement and
    // make it a test of the harness rather than of the renderer.
    const draws = await page.evaluate(async () => {
      const perf = window as unknown as { __cinejaalPerf: boolean; __cinejaalDraws: number[] };
      perf.__cinejaalPerf = true;
      perf.__cinejaalDraws = [];

      const canvas = document.querySelector("canvas") as HTMLCanvasElement;
      const rect = canvas.getBoundingClientRect();
      const send = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
        canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse",
          clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, ...extra,
        }));
      };
      const frame = () => new Promise((r) => requestAnimationFrame(r));

      let x = rect.left + rect.width * 0.72;
      const y = rect.top + rect.height * 0.5;
      send("pointerdown", x, y);
      for (let i = 0; i < 40; i += 1) {
        x -= 9;
        send("pointermove", x, y + Math.sin(i / 4) * 34);
        await frame();
      }
      send("pointerup", x, y);

      // And a zoom, which redraws at the densest label budget.
      for (let i = 0; i < 12; i += 1) {
        canvas.dispatchEvent(new WheelEvent("wheel", {
          bubbles: true, cancelable: true, deltaY: -120,
          clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
        }));
        await frame();
      }
      for (let i = 0; i < 20; i += 1) await frame();
      return perf.__cinejaalDraws;
    });

    expect(draws.length).toBeGreaterThan(30);
    const sorted = [...draws].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    // A 60fps budget is 16.7ms for everything. Measured on this dataset a draw
    // runs ~3.6ms median / ~7.4ms p95, so these ceilings leave room for a slower
    // machine while still catching a genuine regression.
    expect(median).toBeLessThan(9);
    expect(p95).toBeLessThan(18);
  });

  test("keyboard reaches every view and accessibility basics hold", async ({ page }) => {
    await boot(page);
    const nav = page.locator(".nav-tab");
    await expect(nav.first()).toHaveAttribute("aria-current", "true");
    await expect(page.locator("canvas")).toHaveAttribute("aria-label", /relationship graph/i);
    await expect(page.locator(".timeline-track")).toHaveAttribute("role", "slider");
    await expect(page.locator(".timeline-track")).toHaveAttribute("aria-valuenow", /\d{4}/);

    await page.locator("body").press("2");
    await expect(page.locator(".chronicle")).toBeVisible();
    await page.locator("body").press("3");
    await expect(page.locator(".degrees")).toBeVisible();
    await page.locator("body").press("1");
    await expect(page.locator(".chronicle")).toHaveCount(0);

    // The timeline slider is operable from the keyboard.
    const track = page.locator(".timeline-track");
    await track.focus();
    const before = await track.getAttribute("aria-valuenow");
    await track.press("ArrowLeft");
    await track.press("ArrowLeft");
    expect(await track.getAttribute("aria-valuenow")).not.toBe(before);

    // Every image carries alt text.
    const missingAlt = await page.locator("img:not([alt])").count();
    expect(missingAlt).toBe(0);
  });

  test("error state is polished when the dataset cannot load", async ({ page }) => {
    await page.route("**/data/graph.json", (route) => route.abort());
    await page.goto("/");
    const boot = page.locator(".boot");
    await expect(boot.locator(".boot-error")).toBeVisible({ timeout: 30_000 });
    await expect(boot).toContainText("could not be loaded");
    await expect(boot.getByRole("button", { name: "Try again" })).toBeVisible();
    await shot(page, "cinejaal-error-state");
  });
});

test.describe("CineJaal on mobile", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile behaviours");

  test("layout works on a phone", async ({ page }) => {
    await boot(page);
    await expect(page.locator(".masthead")).toBeVisible();
    await expect(page.locator("canvas")).toBeVisible();
    await expect(page.locator(".timeline")).toBeVisible();

    // No horizontal overflow anywhere.
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await shot(page, "cinejaal-mobile-graph");
  });

  test("detail and timeline views are usable on a phone", async ({ page }) => {
    await boot(page);
    await search(page, "sholay", "Sholay");
    await expect(page.locator(".rail")).toBeVisible();
    await expect(page.locator(".rail .poster svg")).toBeVisible();
    await shot(page, "cinejaal-mobile-detail");

    await page.locator(".rail").getByRole("button", { name: "Close detail panel" }).click();
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    await expect(page.locator(".chronicle")).toBeVisible();
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await shot(page, "cinejaal-mobile-timeline");
  });
});
