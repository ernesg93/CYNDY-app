import { expect, test, type Page } from "@playwright/test";

async function snapshotLocalData(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("cyndy");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const storeNames = Array.from(database.objectStoreNames);
    const transaction = database.transaction(storeNames, "readonly");
    const entries = await Promise.all(storeNames.map((storeName) =>
      new Promise<readonly unknown[]>((resolve, reject) => {
        const request = transaction.objectStore(storeName).getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      })));
    database.close();
    return Object.fromEntries(storeNames.map((storeName, index) => [storeName, entries[index]]));
  });
}

async function configureCountCurrencies(page: Page, firstCurrencyName = "US dollar") {
  await page.goto("/onboarding");
  await page.getByLabel("Currency name").fill(firstCurrencyName);
  await page.getByLabel("Symbol").fill("$");
  await page.getByLabel("Currency code").fill("USD");
  await page.getByLabel("Denominations (semicolon separated)").fill(
    Array.from({ length: 14 }, (_, index) => index + 1).join("; "),
  );
  await page.getByRole("button", { name: "Add another currency" }).click();
  await page.getByLabel("Currency name").nth(1).fill("Euro");
  await page.getByLabel("Symbol").nth(1).fill("€");
  await page.getByLabel("Currency code").nth(1).fill("EUR");
  await page.getByLabel("Denominations (semicolon separated)").nth(1).fill("2; 5");
  await page.getByRole("button", { name: "Save configuration" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await page.goto("/count/new");
}

for (const [locale, heading, action, navigation, history] of [
  ["en", "Count details", "Print or save", "CYNDY navigation", "History"],
  ["es", "Detalles del conteo", "Imprimir o Guardar", "Navegación de CYNDY", "Historial"],
] as const) {
  test(`legacy detail prints historical data only on request (${locale})`, async ({ page }) => {
    await configureCountCurrencies(page);
    await page.getByLabel("$1 quantity").fill("3");
    await page.getByLabel("€2 quantity").fill("4");
    await page.getByRole("button", { name: "Save count" }).click();
    await expect(page.getByText("Count saved.")).toBeVisible();
    const id = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("cyndy");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = database.transaction("counts", "readwrite");
      const store = transaction.objectStore("counts");
      const count = await new Promise<{ id: string; note?: string }>((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result[0]);
        request.onerror = () => reject(request.error);
      });
      store.put({ ...count, note: "Historical note\nSecond line" });
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();
      return count.id;
    });
    const before = await snapshotLocalData(page);
    await page.addInitScript((language) => {
      localStorage.setItem("cyndy.locale", language);
      (window as unknown as { printCalls: number }).printCalls = 0;
      window.print = () => { (window as unknown as { printCalls: number }).printCalls++; };
    }, locale);
    await page.goto(`/history/${id}/receipt`);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByText("Historical note Second line")).toHaveCount(0);
    await expect(page.getByRole("table", { name: "US dollar (USD)" })).toBeVisible();
    await expect(page.getByRole("table", { name: "US dollar (USD)" }).getByRole("row")).toHaveCount(2);
    await expect(page.getByRole("table", { name: "Euro (EUR)" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Return to history|Volver al historial/ })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { printCalls: number }).printCalls)).toBe(0);
    await page.getByRole("button", { name: action }).click();
    expect(await page.evaluate(() => (window as unknown as { printCalls: number }).printCalls)).toBe(1);
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText("Historical note Second line")).toHaveCount(0);
    await expect(page.getByRole("table", { name: "US dollar (USD)" })).toBeVisible();
    await expect(page.getByRole("table", { name: "US dollar (USD)" }).getByRole("row")).toHaveCount(2);
    await expect(page.getByRole("button", { name: action })).toBeHidden();
    await expect(page.locator(".bottom-nav")).toBeHidden();
    expect(await page.locator(".detail-table").first().evaluate((node) => getComputedStyle(node).color)).toBe("rgb(0, 0, 0)");
    expect(await snapshotLocalData(page)).toEqual(before);
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("navigation", { name: navigation }).getByRole("link", { name: history }).click();
    await expect(page.getByRole("heading", { name: history, exact: true })).toBeVisible();
  });
}

test("a wrapping currency legend does not overlap its total at wide layouts", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await configureCountCurrencies(page, "United States dollar cash drawer primary operating currency");

  const firstFieldset = page.locator(".currency-fieldset").first();
  const legend = firstFieldset.locator(":scope > legend");
  const total = firstFieldset.locator(":scope > .currency-total");
  await expect(total).toHaveCSS("position", "sticky");

  const [legendBox, totalBox] = await Promise.all([legend.boundingBox(), total.boundingBox()]);
  expect(legendBox).not.toBeNull();
  expect(totalBox).not.toBeNull();
  expect(totalBox!.y).toBeGreaterThanOrEqual(legendBox!.y + legendBox!.height);
});

test("an unknown direct route renders safely without mutating local records", async ({ page }) => {
  await page.goto("/onboarding");
  await page.getByLabel("Currency name").fill("Test Dollar");
  await page.getByLabel("Symbol").fill("$");
  await page.getByLabel("Currency code").fill("TST");
  await page.getByLabel("Denominations (semicolon separated)").fill("1; 5");
  await page.getByRole("button", { name: "Save configuration" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  const before = await snapshotLocalData(page);

  const response = await page.goto("/route-that-does-not-exist");

  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Return home" })).toBeVisible();
  await expect.poll(() => snapshotLocalData(page)).toEqual(before);
});

test("mobile header keeps controls on one row with readable dark colors", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/onboarding");
  const header = page.locator(".app-header");
  const boxes = await Promise.all([header.locator(".home-control").boundingBox(), header.locator(".brand").boundingBox(), header.locator(".header-actions").boundingBox()]);
  expect(boxes.every(Boolean)).toBe(true);
  expect(Math.abs(boxes[0]!.y - boxes[2]!.y)).toBeLessThan(2);
  expect(boxes[1]!.x).toBeGreaterThanOrEqual(boxes[0]!.x + boxes[0]!.width);
  expect(boxes[1]!.x + boxes[1]!.width).toBeLessThanOrEqual(boxes[2]!.x);
  const home = header.locator(".home-control");
  const brand = header.locator(".brand");
  await expect(home).toHaveCSS("color", "rgb(247, 237, 224)");
  await expect(brand).toHaveCSS("color", "rgb(255, 185, 172)");
  for (const [element, background] of [[home, home], [brand, header]] as const) {
    const foregroundColor = await element.evaluate((node) => getComputedStyle(node).color);
    const backgroundColor = await background.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(contrastRatio(foregroundColor, backgroundColor)).toBeGreaterThanOrEqual(4.5);
  }
});

function contrastRatio(foreground: string, background: string) {
  const luminance = (color: string) => {
    const channels = color.match(/\d+/g)!.slice(0, 3).map(Number).map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

for (const theme of ["light", "dark"] as const) {
  test(`offline-ready status uses readable ledger colors in ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("cyndy.theme", value), theme);
    await page.goto("/");
    const status = page.locator("#offline-ready");
    await expect(status).toBeVisible();
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toContainText("Offline access is ready.");
    const color = theme === "light" ? "rgb(41, 39, 33)" : "rgb(247, 237, 224)";
    const background = theme === "light" ? "rgb(255, 253, 248)" : "rgb(48, 42, 37)";
    await expect(status).toHaveCSS("color", color);
    await expect(status).toHaveCSS("background-color", background);
    expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
  });

  test(`empty history symbol uses readable ledger colors in ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("cyndy.theme", value), theme);
    await page.goto("/history");
    await expect(page.getByRole("heading", { name: "No saved counts yet" })).toBeVisible();
    const symbol = page.locator(".history-empty-symbol");
    const color = theme === "light" ? "rgb(132, 56, 53)" : "rgb(255, 185, 172)";
    const background = theme === "light" ? "rgb(255, 253, 248)" : "rgb(48, 42, 37)";
    await expect(symbol).toHaveCSS("color", color);
    await expect(symbol).toHaveCSS("background-color", background);
    expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
    await expect(page.getByRole("link", { name: "Start a count" })).toHaveAttribute("href", "/count/new");
  });
}

test("Libro de caja surfaces retain the approved mobile palette on dashboard, history and settings", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await configureCountCurrencies(page);
  await page.getByLabel("Count title").fill("Morning cash");
  await page.getByLabel("$1 quantity").fill("3");
  await page.getByLabel("€2 quantity").fill("4");
  await page.getByRole("button", { name: "Save count" }).click();
  await expect(page.getByText("Count saved.")).toBeVisible();

  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((value) => localStorage.setItem("cyndy.theme", value), theme);
    for (const [path, heading] of [["/", "Dashboard"], ["/history", "History"], ["/settings", "Settings"]]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await expect(page.locator(".card")).toHaveCSS("background-color", theme === "light" ? "rgb(251, 247, 239)" : "rgb(33, 30, 27)");
      await expect(page.locator(".app-header")).toHaveCSS("border-bottom-style", "double");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (path === "/") {
        await expect(page.locator(".dashboard-card").first()).toContainText("Morning cash");
        await expect(page.locator(".dashboard-card").first()).toContainText("$3 USD");
        await expect(page.locator(".dashboard-card").first()).toContainText("€8 EUR");
      } else if (path === "/history") {
        await expect(page.locator(".history-record-card")).toContainText("Morning cash");
        await expect(page.locator(".history-record-card")).toHaveCSS("border-bottom-style", "solid");
      } else {
        await expect(page.locator(".settings-page fieldset")).toHaveCount(2);
        await expect(page.locator(".settings-page fieldset").first()).toHaveCSS("background-color", theme === "light" ? "rgb(255, 253, 248)" : "rgb(48, 42, 37)");
      }
    }
  }
});

test("mobile count rows keep denomination, quantity and subtotal on one line", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await configureCountCurrencies(page);
  const row = page.locator(".denomination-row").first();
  const geometry = await row.evaluate((element) => {
    const label = element.querySelector(".denomination-value")!.getBoundingClientRect();
    const input = element.querySelector("input")!.getBoundingClientRect();
    const subtotal = element.querySelector(".denomination-subtotal")!.getBoundingClientRect();
    return { labelTop: label.top, inputTop: input.top, subtotalTop: subtotal.top,
      inputHeight: input.height, overflow: document.documentElement.scrollWidth > innerWidth };
  });
  expect(geometry.labelTop).toBe(geometry.inputTop);
  expect(geometry.subtotalTop).toBe(geometry.inputTop);
  expect(geometry.inputHeight).toBeGreaterThanOrEqual(44);
  expect(geometry.overflow).toBe(false);
});

for (const width of [320, 360, 375, 390]) {
  test(`grouped denomination and row values remain visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/onboarding");
    await page.getByLabel("Currency name").fill("Peso");
    await page.getByLabel("Symbol").fill("$");
    await page.getByLabel("Currency code").fill("CUP");
    await page.getByLabel("Denominations (semicolon separated)").fill("20,000; 1");
    await page.getByRole("button", { name: "Save configuration" }).click();
    await page.goto("/count/new");
    const input = page.getByLabel("$20,000 quantity");
    await input.fill("99999999");
    const geometry = await input.locator("..").evaluate((row) => {
      const label = row.querySelector<HTMLElement>(".denomination-value")!;
      const range = document.createRange();
      range.selectNodeContents(label);
      const items = [...row.querySelectorAll<HTMLElement>(".denomination-value, input, .denomination-subtotal")];
      return { lines: range.getClientRects().length,
        fits: items.every((item) => item.scrollWidth <= item.clientWidth && item.scrollHeight <= item.clientHeight),
        overflow: document.documentElement.scrollWidth > innerWidth };
    });
    expect(geometry).toEqual({ lines: 1, fits: true, overflow: false });
  });
}

test("quantity editing rejects invalid typing and paste while allowing grouped paste", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await configureCountCurrencies(page);
  const input = page.getByLabel("$1 quantity");
  await input.fill("1234");
  await input.press("End");
  await input.pressSequentially("a-");
  await expect(input).toHaveValue("1,234");
  await input.selectText();
  await page.evaluate(() => navigator.clipboard.writeText("12x34"));
  await input.press("Control+v");
  await expect(input).toHaveValue("1,234");
  await expect(input.locator("..").locator(".denomination-subtotal")).toHaveText("1,234");
  await page.evaluate(() => navigator.clipboard.writeText("5,678"));
  await input.press("Control+v");
  await expect(input).toHaveValue("5,678");
  await expect(input).toHaveAttribute("inputmode", "numeric");
});

// Temporary CI diagnostics for the existing currency geometry tests; not for merge.
async function logCurrencyDiagnostics(page: Page, stage: string) {
  try {
    const dom = await page.evaluate(() => ({
      url: location.href,
      fieldsets: [...document.querySelectorAll("fieldset")].map((node) => node.outerHTML),
      headings: [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].map((node) => node.outerHTML),
      inputs: [...document.querySelectorAll("input")].map((node) => ({ html: node.outerHTML, value: node.value })),
    }));
    console.log(`[currency diagnostic: ${stage}] DOM`, JSON.stringify(dom));
    const groups = page.getByRole("group");
    const groupCount = await groups.count();
    const groupSnapshots = await Promise.all(Array.from({ length: groupCount }, (_, index) => groups.nth(index).ariaSnapshot()));
    const pesoGroupCount = await page.getByRole("group", { name: "Peso (CUP)" }).count();
    console.log(`[currency diagnostic: ${stage}] groups`, JSON.stringify({
      groupCount, pesoGroupCount, groupSnapshots,
    }));
  } catch (error) {
    console.log(`[currency diagnostic: ${stage}] collection failed; URL: ${page.url()}`, error);
  }
}

// Temporary timing probe: log classifications only, never IndexedDB values or URLs.
async function traceCurrencyTransactions(page: Page) {
  page.on("console", (message) => {
    if (message.text().startsWith("[currency timing]")) console.log(message.text());
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) console.log(`[currency timing] ${Date.now()} main-frame navigated`);
  });
  await page.addInitScript(() => {
    const log = (event: string) => console.log(`[currency timing] ${Date.now()} ${Math.round(performance.now())} ${event}`);
    const route = location.pathname === "/onboarding" ? "onboarding" : location.pathname === "/count/new" ? "count" : "other";
    log(`document ${route} init`);
    for (const event of ["DOMContentLoaded", "visibilitychange", "pagehide", "beforeunload", "unload"] as const) {
      window.addEventListener(event, () => log(`document ${route} ${event}`));
    }
    let nextId = 0;
    const ids = new WeakMap<IDBTransaction, number>();
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const result = transaction.apply(this, args);
      if (this.name === "cyndy" && result.objectStoreNames.contains("settings")) {
        const id = ++nextId;
        ids.set(result, id);
        log(`transaction ${id} ${result.mode} created`);
        for (const event of ["complete", "abort", "error"] as const) {
          result.addEventListener(event, () => log(`transaction ${id} ${event}`));
        }
      }
      return result;
    };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      const id = ids.get(this.transaction);
      if (id !== undefined && this.name === "settings" && key === "currency-configurations") {
        log(`transaction ${id} config get returned request`);
        request.addEventListener("success", () => log(`transaction ${id} config get success ${request.result === undefined ? "missing" : "present"}`));
        request.addEventListener("error", () => log(`transaction ${id} config get error`));
      }
      return request;
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = key === undefined ? put.call(this, value) : put.call(this, value, key);
      const id = ids.get(this.transaction);
      if (id !== undefined && this.name === "settings" && value?.key === "currency-configurations") {
        log(`transaction ${id} config put returned request`);
        request.addEventListener("success", () => log(`transaction ${id} config put success`));
        request.addEventListener("error", () => log(`transaction ${id} config put error`));
      }
      return request;
    };
  });
}

for (const additionalCurrency of [false, true]) test(`five digit denominations and large totals fit on mobile (${additionalCurrency ? "two currencies" : "one currency"})`, async ({ page }) => {
  try {
    await traceCurrencyTransactions(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/onboarding");
    await page.getByLabel("Currency name").fill("Peso");
    await page.getByLabel("Symbol").fill("$");
    await page.getByLabel("Currency code").fill("CUP");
    await page.getByLabel("Denominations (semicolon separated)").fill("20,000; 1");
    if (additionalCurrency) {
      await page.getByRole("button", { name: "Add another currency" }).click();
      await page.getByLabel("Currency name").nth(1).fill("Dollar");
      await page.getByLabel("Symbol").nth(1).fill("$");
      await page.getByLabel("Currency code").nth(1).fill("USD");
      await page.getByLabel("Denominations (semicolon separated)").nth(1).fill("10; 1");
    }
    await page.getByRole("button", { name: "Save configuration" }).click();
    console.log(`[currency timing] ${Date.now()} save click returned; count navigation requested`);
    await page.goto("/count/new");
    await page.getByLabel("$20,000 quantity").fill("99999999");
    await logCurrencyDiagnostics(page, "after fill");
    const geometry = await page.getByRole("group", { name: "Peso (CUP)" }).evaluate((fieldset) => {
      const label = fieldset.querySelector<HTMLElement>(".denomination-value")!;
      const total = fieldset.querySelector<HTMLElement>(".currency-total")!;
      return { labelFits: label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight,
        labelHeight: label.getBoundingClientRect().height, totalFont: getComputedStyle(total).fontSize,
        totalFits: total.scrollWidth <= total.clientWidth };
    });
    expect(geometry.labelFits).toBe(true);
    expect(geometry.labelHeight).toBeLessThan(60);
    expect(parseFloat(geometry.totalFont)).toBeGreaterThanOrEqual(16);
    expect(geometry.totalFits).toBe(true);
  } catch (error) {
    await logCurrencyDiagnostics(page, "failure");
    throw error;
  }
});

test("large quantities remain visible without overflowing their mobile row", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await configureCountCurrencies(page);
  const input = page.getByLabel("$14 quantity");
  await input.fill("99999999");
  const row = page.locator(".denomination-row").first();
  const subtotal = row.locator(".denomination-subtotal");
  await expect(subtotal).toHaveText("1,399,999,986");
  await expect(subtotal).toHaveClass(/denomination-subtotal--long/);
  const fit = await row.evaluate((element) => {
    const input = element.querySelector("input")!;
    const subtotal = element.querySelector<HTMLElement>(".denomination-subtotal")!;
    return { inputFits: input.scrollWidth <= input.clientWidth, subtotalFits: subtotal.scrollWidth <= subtotal.clientWidth,
      overflow: document.documentElement.scrollWidth > innerWidth };
  });
  expect(fit).toEqual({ inputFits: true, subtotalFits: true, overflow: false });
});

test("ledger rows align numeric values and accommodate extreme subtotals on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/onboarding");
  await page.getByLabel("Currency name").fill("Peso");
  await page.getByLabel("Symbol").fill("$");
  await page.getByLabel("Currency code").fill("CUP");
  await page.getByLabel("Denominations (semicolon separated)").fill("20,000; 1");
  await page.getByRole("button", { name: "Save configuration" }).click();
  await page.goto("/count/new");
  const input = page.getByLabel("$20,000 quantity");
  await input.fill("99999999");
  await expect(input).toHaveValue("99,999,999");
  await input.fill("999999999");
  await expect(input).toHaveValue("99,999,999");
  await expect(page.getByText("Maximum 8 digits; the previous value was kept.")).toBeVisible();
  const row = input.locator("..");
  await expect(row.locator(".denomination-value")).toHaveText("20,000");
  await expect(row.locator(".denomination-subtotal")).toHaveText("1,999,999,980,000");
  await expect(input).toHaveCSS("text-align", "center");
  await expect(row.locator(".denomination-value")).toHaveCSS("justify-content", "center");
  await expect(row.locator(".denomination-subtotal")).toHaveCSS("justify-content", "center");
  await expect(row.locator(".denomination-value")).toHaveCSS("background-color", "rgb(48, 42, 37)");
  const fit = await row.evaluate((node) => [...node.querySelectorAll<HTMLElement>(".denomination-value, input, .denomination-subtotal")].every((item) => item.scrollWidth <= item.clientWidth && item.scrollHeight <= item.clientHeight));
  expect(fit).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("each currency total remains sticky within its own fieldset", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 600 });
  await configureCountCurrencies(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Denominations (semicolon separated)").nth(1).fill(Array.from({ length: 14 }, (_, i) => i + 1).join("; "));
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByRole("link", { name: "Count", exact: true }).click();
  for (const [index, symbol] of [[0, "$"], [1, "€"]] as const) {
    const field = page.locator(".currency-fieldset").nth(index);
    await field.getByLabel(`${symbol}7 quantity`).evaluate((node) => {
      window.scrollTo(0, window.scrollY + node.getBoundingClientRect().top - 300);
    });
    const position = await field.evaluate((node) => {
      const fieldBox = node.getBoundingClientRect();
      const total = node.querySelector<HTMLElement>(".currency-total")!;
      const box = total.getBoundingClientRect();
      return { position: getComputedStyle(total).position, top: box.top, bottom: box.bottom, fieldBottom: fieldBox.bottom };
    });
    expect(position.position).toBe("sticky");
    expect(position.top).toBeGreaterThanOrEqual(0);
    expect(position.top).toBeLessThanOrEqual(68);
    expect(position.bottom).toBeLessThanOrEqual(position.fieldBottom);
  }
});

test("duplicate alert is modal and supports cancel, Escape and confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await configureCountCurrencies(page);
  await page.getByLabel("$1 quantity").fill("2");
  const save = page.getByRole("button", { name: "Save count" });
  await save.click();
  await expect(page.getByText("Count saved.")).toBeVisible();
  const before = await snapshotLocalData(page);
  const dialog = page.getByRole("alertdialog", { name: "This count has already been saved. Save it again?" });
  await save.click();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((node: HTMLDialogElement) => node.matches(":modal"))).toBe(true);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(save).toBeFocused();
  expect(await snapshotLocalData(page)).toEqual(before);
  await save.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(save).toBeFocused();
  expect(await snapshotLocalData(page)).toEqual(before);
  await save.click();
  await dialog.getByRole("button", { name: "Save again" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => JSON.stringify(await snapshotLocalData(page)) !== JSON.stringify(before)).toBe(true);
});

test("compact currency totals stay fieldset-bound and clear keyboard focus at 200% zoom", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 520 });
  await configureCountCurrencies(page);
  await page.evaluate(() => { document.documentElement.style.zoom = "2"; });

  const firstFieldset = page.locator(".currency-fieldset").first();
  const nextFieldset = page.locator(".currency-fieldset").nth(1);
  const total = firstFieldset.locator(".currency-total");
  await expect(total).toHaveCSS("position", "sticky");

  const target = firstFieldset.getByLabel("$11 quantity");
  const previous = firstFieldset.getByLabel("$12 quantity");
  await previous.focus();
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();

  const focusedGeometry = await target.evaluate((input) => {
    const inputBox = input.getBoundingClientRect();
    const totalBox = document.querySelector(".currency-total")!.getBoundingClientRect();
    return {
      inputTop: inputBox.top,
      inputBottom: inputBox.bottom,
      totalTop: totalBox.top,
      totalBottom: totalBox.bottom,
    };
  });
  expect(focusedGeometry.inputBottom).toBeGreaterThan(focusedGeometry.totalBottom);
  expect(focusedGeometry.inputTop).toBeLessThan(page.viewportSize()!.height);

  await nextFieldset.scrollIntoViewIfNeeded();
  const boundaryGeometry = await page.evaluate(() => {
    const first = document.querySelectorAll<HTMLElement>(".currency-fieldset")[0].getBoundingClientRect();
    const second = document.querySelectorAll<HTMLElement>(".currency-fieldset")[1].getBoundingClientRect();
    const totalBox = document.querySelector<HTMLElement>(".currency-total")!.getBoundingClientRect();
    return {
      firstBottom: first.bottom,
      secondTop: second.top,
      totalBottom: totalBox.bottom,
      hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  expect(boundaryGeometry.totalBottom).toBeLessThanOrEqual(boundaryGeometry.firstBottom);
  expect(boundaryGeometry.totalBottom).toBeLessThanOrEqual(boundaryGeometry.secondTop);
  expect(boundaryGeometry.hasHorizontalOverflow).toBe(false);
});
