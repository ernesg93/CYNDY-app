import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { registerOfflineShell, type ServiceWorkerContainerLike } from "./register-offline-shell";

const readText = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), "utf8");

describe("PWA install metadata", () => {
  it("describes a host-neutral standalone app with scalable icons", () => {
    const manifest = JSON.parse(readText("../../public/manifest.webmanifest"));

    expect(manifest).toMatchObject({
      name: "CYNDY",
      short_name: "CYNDY",
      id: "/",
      start_url: "/",
      scope: "/",
      display: "standalone",
      theme_color: "#17566d",
      background_color: "#f8f4eb",
    });
    expect(manifest.icons).toEqual([
      expect.objectContaining({ src: "/icons/cyndy-192-v2.svg", sizes: "192x192" }),
      expect.objectContaining({ src: "/icons/cyndy-512-v2.svg", sizes: "512x512" }),
    ]);

    for (const size of [192, 512]) {
      const oldIcon = readText(`../../public/icons/cyndy-${size}.svg`);
      const newIcon = readText(`../../public/icons/cyndy-${size}-v2.svg`);
      expect(newIcon).toBe(oldIcon);
      const icon = new DOMParser().parseFromString(newIcon, "image/svg+xml");
      expect(icon.documentElement.getAttribute("aria-label")).toBe("CYNDY");
      expect(icon.querySelector("rect")?.getAttribute("fill")).toBe("#17566d");
      expect(icon.querySelector("path")?.getAttribute("d")).toBe("M19 17 L50 51 L81 17 M50 51 V84");
    }

    const index = readText("../../index.html");
    expect(index).toContain('<meta name="theme-color" content="#17566d" />');
    expect(index).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(index).toContain('id="offline-ready" role="status" hidden');
  });
});

describe("offline shell registration", () => {
  it("starts registration during bootstrap instead of waiting for window load", () => {
    const bootstrap = readText("../main.tsx");

    expect(bootstrap).not.toContain("window.addEventListener");
    expect(bootstrap.indexOf("void registerOfflineShell(")).toBeGreaterThan(-1);
    expect(bootstrap.indexOf("void registerOfflineShell(")).toBeLessThan(
      bootstrap.indexOf("createRoot(root).render"),
    );
  });

  it("uses the active document language for the offline-ready announcement", () => {
    const bootstrap = readText("../main.tsx");

    expect(bootstrap).toContain('document.documentElement.lang === "es"');
    expect(bootstrap).toContain("El acceso sin conexión está listo.");
    expect(bootstrap).toContain("status.lang = locale");
  });

  it("announces offline availability only after an active worker is ready", async () => {
    let activate!: () => void;
    const ready = new Promise<void>((resolve) => {
      activate = resolve;
    });
    const serviceWorker: ServiceWorkerContainerLike = {
      register: vi.fn().mockResolvedValue(undefined),
      ready,
    };
    const announceReady = vi.fn();

    const registration = registerOfflineShell(serviceWorker, announceReady);
    await Promise.resolve();
    expect(announceReady).not.toHaveBeenCalled();

    activate();
    await registration;

    expect(serviceWorker.register).toHaveBeenCalledWith("/service-worker.js", { scope: "/" });
    expect(announceReady).toHaveBeenCalledOnce();
  });

  it("does not promise offline access when service workers are unavailable", async () => {
    const announceReady = vi.fn();

    await registerOfflineShell(undefined, announceReady);

    expect(announceReady).not.toHaveBeenCalled();
  });
});

describe("service worker boundaries", () => {
  it("precaches and revisions both legacy and versioned icons", () => {
    const config = readText("../../vite.config.ts");
    for (const size of [192, 512]) {
      for (const suffix of ["", "-v2"]) {
        expect(config).toContain(`["/icons/cyndy-${size}${suffix}.svg", "./public/icons/cyndy-${size}${suffix}.svg"]`);
      }
    }
  });

  it("generates the worker after Vite emits the final index", () => {
    const config = readText("../../vite.config.ts");

    expect(config).toMatch(/generateBundle:\s*{\s*order: "post"/);
  });

  it("uses the non-redirected root shell from the active cache for navigation", () => {
    const source = readText("./service-worker.js");
    const config = readText("../../vite.config.ts");

    expect(config).not.toContain('"/index.html"');
    expect(config).toContain('.filter((fileName) => fileName !== "index.html")');
    expect(source).toContain("caches.open(CACHE_NAME)");
    expect(source).toContain('cache.match("/")');
    expect(source).not.toContain('caches.match("/index.html")');
    expect(source).toContain("cache.match(request, { ignoreVary: true })");
    expect(source).not.toContain("indexedDB");
    expect(source).not.toContain("cache.put");
  });
});
