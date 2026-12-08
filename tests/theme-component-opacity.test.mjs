/**
 * Component Opacity: the theme panel slider that moves all resting dashboard
 * panels, nested sub-surfaces, borders, and backdrop blurs through one :root
 * + CSS surface-token seam without inline-stamping individual component IDs.
 * At 0%, resting surfaces and blurs drop to 0 while primary hover/active
 * highlights stay legible. Portaled surfaces read the same :root copies.
 * The stylesheet half is read through jsdom's CSSOM: the browser's own parse,
 * so a selector or declaration that no longer exists fails here.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  assertRootDeclaration,
  assertRule,
  collapse,
  loadPageDom,
  repoRoot,
  ruleFor,
  stylesheetRules,
} from "./harness.mjs";

const THEME_SCRIPTS = ["js/settings-registry.js", "js/theme-tokens.js", "js/themes.js"];
const HIGHLIGHT_VARIABLES = [
  "--theme-highlight-bg-hover",
  "--theme-highlight-active-bg",
  "--theme-highlight-border",
  "--theme-highlight-light-bg",
  "--theme-highlight-light-subtle-bg",
  "--theme-highlight-shadow",
];
const COMPONENT_ROOT_VARIABLES = [
  "--component-opacity-factor",
  "--component-blur-factor",
  "--component-glass-bg",
  "--component-glass-bg-hover",
  "--component-glass-border",
  "--component-glass-bg-subtle",
  "--component-highlight-bg-hover",
  "--component-highlight-active-bg",
  "--component-highlight-border",
  "--component-highlight-light-bg",
  "--component-highlight-light-subtle-bg",
  "--component-highlight-shadow",
];

/** The real index.html, with the theme manager over it and no storage. */
function bootThemes() {
  const document = loadPageDom("index.html");
  const window = document.defaultView;
  for (const relPath of THEME_SCRIPTS) {
    window.eval(fs.readFileSync(path.join(repoRoot, relPath), "utf8"));
  }
  const themes = new window.ThemeManager({
    getSettings: () => ({ theme: {} }),
    saveSettings() {},
  });
  return { document, window, themes };
}

const valuesOf = (element, variables) =>
  variables.map((variable) => element.style.getPropertyValue(variable));

test("componentOpacity = 0 drops resting surfaces and blur to 0 on :root while highlights follow unified accentOpacity", () => {
  const { document, themes } = bootThemes();
  const root = document.documentElement;
  const card = document.getElementById("prayerTimesCard");

  themes.setMainGridComponentOpacity(0);

  assert.equal(root.style.getPropertyValue("--component-opacity-factor"), "0");
  assert.equal(root.style.getPropertyValue("--component-blur-factor"), "0");
  assert.match(root.style.getPropertyValue("--component-glass-bg"), /,\s*0\)$/);
  assert.match(root.style.getPropertyValue("--component-glass-bg-hover"), /,\s*0\)$/);
  assert.match(root.style.getPropertyValue("--component-glass-border"), /,\s*0\)$/);
  assert.equal(
    root.style.getPropertyValue("--component-glass-bg-subtle"),
    "rgba(255, 255, 255, 0)",
  );

  // Active/hover primary highlights follow unified accentOpacity (default 75%) on both :root and component mirrors.
  const activeBg = root.style.getPropertyValue("--component-highlight-active-bg");
  const hoverBg = root.style.getPropertyValue("--component-highlight-bg-hover");
  const border = root.style.getPropertyValue("--component-highlight-border");
  assert.equal(activeBg, root.style.getPropertyValue("--theme-highlight-active-bg"));
  assert.equal(hoverBg, root.style.getPropertyValue("--theme-highlight-bg-hover"));
  assert.equal(border, root.style.getPropertyValue("--theme-highlight-border"));
  assert.equal(root.style.getPropertyValue("--accent-opacity"), "0.75");
  assert.match(activeBg, /rgba\([^)]+,\s*0\.75\)/);
  assert.match(hoverBg, /rgba\([^)]+,\s*0\.862\)/);
  assert.match(border, /rgba\([^)]+,\s*0\.863\)/);

  // No 21-ID inline variable stamping on individual dashboard panels.
  assert.equal(card.style.getPropertyValue("--glass-bg"), "");
  assert.equal(card.style.getPropertyValue("--surface-opacity"), "");
  assert.deepEqual(valuesOf(card, HIGHLIGHT_VARIABLES), ["", "", "", "", "", ""]);
});

test("componentOpacity = 35 writes scaled surface tokens on :root while highlights stay unified with accentOpacity", () => {
  const { document, themes } = bootThemes();
  const root = document.documentElement;
  const card = document.getElementById("prayerTimesCard");
  document.getElementById("sidebarLeft").appendChild(card);

  themes.setMainGridComponentOpacity(35);

  assert.equal(root.style.getPropertyValue("--component-opacity-factor"), "0.35");
  assert.equal(root.style.getPropertyValue("--component-blur-factor"), "1");
  assert.match(root.style.getPropertyValue("--component-glass-bg"), /,\s*0\.35\)$/);
  assert.match(root.style.getPropertyValue("--component-glass-bg-hover"), /,\s*0\.45\)$/);
  assert.match(root.style.getPropertyValue("--component-glass-border"), /,\s*0\.4\)$/);
  assert.equal(
    root.style.getPropertyValue("--component-glass-bg-subtle"),
    "rgba(255, 255, 255, 0.021)",
  );

  // Highlight tokens mirror unified accentOpacity (default 75%) regardless of componentOpacity.
  const lightBg = root.style.getPropertyValue("--component-highlight-light-bg");
  const border = root.style.getPropertyValue("--component-highlight-border");
  assert.equal(
    lightBg.slice(0, lightBg.lastIndexOf(",")),
    border.slice(0, border.lastIndexOf(",")),
  );
  assert.equal(lightBg.slice(lightBg.lastIndexOf(",")), ", 0.862)");
  assert.equal(
    root.style.getPropertyValue("--component-highlight-active-bg"),
    root.style.getPropertyValue("--theme-highlight-active-bg"),
  );

  // Theme RGB channel tokens and global glass opacity factor are published on :root.
  assert.ok(root.style.getPropertyValue("--primary-rgb").length > 0);
  assert.ok(root.style.getPropertyValue("--primary-light-rgb").length > 0);
  assert.ok(root.style.getPropertyValue("--primary-dark-rgb").length > 0);
  assert.ok(root.style.getPropertyValue("--accent-gold-rgb").length > 0);
  assert.ok(root.style.getPropertyValue("--accent-bg-rgb").length > 0);
  assert.equal(
    root.style.getPropertyValue("--glass-opacity-factor"),
    root.style.getPropertyValue("--surface-opacity"),
  );

  // Individual components stay free of inline opacity/highlight stamping.
  assert.equal(card.getAttribute("style"), null);

  // Light mode flips subtle surface tint to dark slate RGB channels.
  themes.setMode("light");
  assert.equal(root.style.getPropertyValue("--surface-tint-rgb"), "15, 23, 42");
  assert.equal(
    root.style.getPropertyValue("--component-glass-bg-subtle"),
    "rgba(15, 23, 42, 0.021)",
  );
});

test("itemOpacity drives --item-opacity-factor independently of componentOpacity and persists", () => {
  const document = loadPageDom("index.html");
  const window = document.defaultView;
  for (const relPath of THEME_SCRIPTS) {
    window.eval(fs.readFileSync(path.join(repoRoot, relPath), "utf8"));
  }
  const saved = [];
  const themes = new window.ThemeManager({
    getSettings: () => ({ theme: {} }),
    saveSettings(s) { saved.push(s.theme.itemOpacity); },
  });
  const root = document.documentElement;

  assert.equal(
    root.style.getPropertyValue("--item-opacity-factor"),
    "1",
    "defaults to 100%",
  );

  themes.setMainGridComponentOpacity(0);
  themes.setItemOpacity(40);

  assert.equal(root.style.getPropertyValue("--component-opacity-factor"), "0");
  assert.equal(root.style.getPropertyValue("--item-opacity-factor"), "0.4");
  assert.equal(themes.getItemOpacity(), 40);

  // Nested item glass tokens follow itemOpacity, not componentOpacity.
  const itemBg = root.style.getPropertyValue("--item-glass-bg");
  // 40% item opacity x 0.5 resting scale = 0.2, matching the card at its default.
  assert.equal(itemBg, "rgba(26, 95, 74, 0.2)", "item glass is scaled by 40% x 0.5, not 0%");
  assert.notEqual(
    itemBg,
    root.style.getPropertyValue("--component-glass-bg"),
    "component glass is at 0% while item glass stays visible",
  );
  assert.ok(root.style.getPropertyValue("--item-glass-border").length > 0);
  assert.ok(root.style.getPropertyValue("--item-glass-bg-hover").length > 0);

  // Clamped to the 0..100 rule.
  themes.setItemOpacity(240);
  assert.equal(themes.getItemOpacity(), 100);

  // Persisted with the rest of the theme block; save=false skips the write.
  saved.length = 0;
  themes.setItemOpacity(55, false);
  assert.deepEqual(saved, []);
  themes.setItemOpacity(55);
  assert.deepEqual(saved, [55]);

  const slider = document.getElementById("themeItemOpacity");
  assert.ok(slider, "index.html must ship the Item Opacity slider");
  assert.equal(slider.max, "100");
});

test("accentOpacity slider UI, Card Glass Opacity label, and 0%/75%/100% accent token scaling", () => {
  const { document, themes } = bootThemes();
  const root = document.documentElement;

  const glassGroup = document.getElementById("themeGlassOpacityGroup");
  assert.equal(
    glassGroup.querySelector(".setting-label").textContent.trim(),
    "Card Glass Opacity",
  );
  assert.match(
    glassGroup.querySelector(".setting-hint").textContent,
    /main grid cards and their\s*borders, independently of Component Opacity/i,
  );

  const accentGroup = document.getElementById("themeAccentOpacityGroup");
  assert.equal(
    accentGroup.nextElementSibling,
    document.getElementById("themeComponentOpacityGroup"),
  );
  assert.equal(
    accentGroup.querySelector(".setting-label").textContent.trim(),
    "Accent & Active Opacity",
  );
  const accentSlider = document.getElementById("themeAccentOpacity");
  assert.equal(accentSlider.type, "range");
  assert.equal(accentSlider.min, "0");
  assert.equal(accentSlider.max, "100");
  assert.equal(accentSlider.step, "1");
  assert.equal(accentSlider.value, "75");
  assert.equal(
    document.getElementById("themeAccentOpacityValue").textContent.trim(),
    "75%",
  );

  // 0%: transparent fills, no shadow, crisp border, mode-readable text
  themes.setAccentOpacity(0, false);
  assert.equal(themes.getAccentOpacity(), 0);
  assert.equal(root.style.getPropertyValue("--accent-opacity"), "0");
  assert.match(root.style.getPropertyValue("--accent-surface-bg"), /,\s*0\)/);
  assert.match(root.style.getPropertyValue("--theme-highlight-active-bg"), /,\s*0\)/);
  assert.equal(root.style.getPropertyValue("--accent-surface-shadow"), "none");
  assert.match(root.style.getPropertyValue("--accent-surface-border"), /,\s*0\.45\)$/);
  assert.equal(root.style.getPropertyValue("--accent-surface-text"), "#ffffff");

  themes.setMode("light", false);
  assert.equal(
    root.style.getPropertyValue("--accent-surface-text"),
    root.style.getPropertyValue("--text-primary"),
  );

  // 100%: solid fills and on-primary text
  themes.setAccentOpacity(100, false);
  assert.equal(root.style.getPropertyValue("--accent-opacity"), "1");
  assert.match(root.style.getPropertyValue("--accent-surface-bg"), /,\s*1\)/);
  assert.match(root.style.getPropertyValue("--accent-surface-border"), /,\s*1\)$/);
  assert.equal(
    root.style.getPropertyValue("--accent-surface-text"),
    root.style.getPropertyValue("--on-primary-text"),
  );
});

test("turning glass off removes all component vars and sets surface blur factor to 0", () => {
  const { document, themes } = bootThemes();
  const root = document.documentElement;

  themes.setMainGridComponentOpacity(35);
  themes.setGlassEnabled(false);

  assert.deepEqual(
    valuesOf(root, COMPONENT_ROOT_VARIABLES),
    Array(COMPONENT_ROOT_VARIABLES.length).fill(""),
  );
  assert.equal(root.style.getPropertyValue("--surface-blur-factor"), "0");
  assert.equal(root.style.getPropertyValue("--surface-opacity"), "1");
});

test("the stylesheet declares tiered surface defaults and dashboard + per-card local scopes", () => {
  assertRootDeclaration("--surface-opacity", "0.5");
  assertRootDeclaration("--item-opacity-factor", "1");
  assertRootDeclaration("--surface-blur-factor", "1");
  assertRootDeclaration("--surface-tint-rgb", "255, 255, 255");
  assertRootDeclaration("--glass-bg-subtle", "var(--surface-inset)");
  assertRootDeclaration("--component-highlight-active-bg", "var(--theme-highlight-active-bg)");
  // jsdom collapses color-mix(), so read the thumb tokens from the CSS text.
  const css = fs.readFileSync(path.join(repoRoot, "css/styles.css"), "utf8");
  assert.match(css, /--scrollbar-thumb:[^;]*var\(--scrollbar-opacity-factor\)/, "scrollbar thumb follows Scrollbar Opacity only");
  assert.match(css, /--scrollbar-thumb-hover:[^;]*var\(--scrollbar-opacity-factor\)/);
  assert.doesNotMatch(css, /--scrollbar-thumb:[^;]*var\(--item-opacity-factor\)/);
  assert.match(css, /--scrollbar-track:[^;]*var\(--scrollbar-opacity-factor\)/, "scrollbar track follows Scrollbar Opacity too");
  assert.match(css, /--scrollbar-track-strong:[^;]*var\(--scrollbar-opacity-factor\)/);

  assertRule('[data-theme-mode="light"]', {
    "--surface-tint-rgb": "15, 23, 42",
  });
  assertRule('html[data-glass-enabled="false"], [data-glass-enabled="false"]', {
    "--surface-blur-factor": "0",
  });

  const scopeRule = stylesheetRules().find(
    (rule) =>
      rule.selectorText &&
      rule.style.getPropertyValue("--surface-opacity").trim() === "var(--component-opacity-factor)" &&
      rule.style.getPropertyValue("--glass-bg").trim() === "var(--component-glass-bg)",
  );
  assert.ok(scopeRule, "missing Dashboard Surface Scope CSS rule");
  const scopeSelector = collapse(scopeRule.selectorText);
  for (const needle of [
    ".main-container",
    "#sidebarLeft",
    "#sidebarRight",
    "#momentModeLayout",
    ".floating-card",
    ".pinned-apps-grid",
    ".search-bar-shell",
    ".quote-container",
    ":not([data-glass-enabled])",
    'html:not([data-glass-enabled="false"])',
  ]) {
    assert.ok(
      scopeSelector.includes(needle),
      `Dashboard Surface Scope must cover ${needle}`,
    );
  }
  assert.ok(
    !/\.pinned-apps-section|\.search-bar-section|\.quote-section/.test(scopeSelector),
    "panels are the surface elements (.pinned-apps-grid, .search-bar-shell, .quote-container), not their wrapper sections",
  );
  assert.equal(
    collapse(scopeRule.style.getPropertyValue("--surface-blur-factor")),
    "var(--component-blur-factor)",
  );
  assert.equal(
    collapse(scopeRule.style.getPropertyValue("--theme-highlight-bg-hover")),
    "var(--component-highlight-bg-hover)",
  );

  const localDerivationRule = stylesheetRules().find(
    (rule) =>
      rule.selectorText &&
      rule.selectorText.includes("[data-glass-enabled]") &&
      !rule.selectorText.includes(":root") &&
      rule.style.getPropertyValue("--surface-inset").trim().length > 0 &&
      rule.style.getPropertyValue("--action-btn-bg").trim().length > 0 &&
      rule.style.getPropertyValue("--scrollbar-track").trim().length > 0,
  );
  assert.ok(localDerivationRule, "missing Local Tiered Derivation CSS rule");
  const localSel = collapse(localDerivationRule.selectorText);
  for (const needle of [
    ".main-container",
    "#sidebarLeft",
    "#sidebarRight",
    "#momentModeLayout",
    ".floating-card",
    ".pinned-apps-grid",
    ".search-bar-shell",
    ".quote-container",
    "[data-glass-enabled]",
  ]) {
    assert.ok(localSel.includes(needle), `Local Tiered Derivation must cover ${needle}`);
  }
  for (const token of [
    "--surface-inset",
    "--surface-inset-strong",
    "--surface-inset-hover",
    "--surface-control",
    "--surface-control-hover",
    "--surface-border-subtle",
    "--surface-border",
    "--surface-scrim",
    "--action-btn-bg",
    "--action-btn-bg-hover",
    "--scrollbar-track",
    "--scrollbar-track-strong",
  ]) {
    assert.ok(
      localDerivationRule.style.getPropertyValue(token).trim().length > 0,
      `Local Tiered Derivation must recompute ${token}`,
    );
  }
  for (const token of [
    "--surface-inset",
    "--surface-control",
    "--surface-border",
  ]) {
    assert.match(
      localDerivationRule.style.getPropertyValue(token),
      /var\(--item-opacity-factor\)/,
      `${token} must follow Item Opacity, not Component Opacity`,
    );
  }
  assert.match(
    localDerivationRule.style.getPropertyValue("--surface-scrim"),
    /var\(--surface-opacity\)/,
    "the card scrim stays on Component Opacity",
  );

  // Card Item Scope: every descendant of a dashboard panel rebinds the glass
  // tokens to the Item Opacity copies, so chip/input/button rules follow it.
  const itemScopeRule = stylesheetRules().find(
    (rule) =>
      rule.selectorText &&
      rule.style.getPropertyValue("--glass-bg").trim() === "var(--item-glass-bg)",
  );
  assert.ok(itemScopeRule, "missing Card Item Scope CSS rule");
  const itemScopeSelector = collapse(itemScopeRule.selectorText);
  for (const needle of [
    ".main-container",
    "#sidebarLeft",
    "#sidebarRight",
    "#momentModeLayout",
    ".floating-card",
    ".pinned-apps-grid",
    ".search-bar-shell",
    ".quote-container",
    ":not([data-glass-enabled])",
    'html:not([data-glass-enabled="false"])',
  ]) {
    assert.ok(
      itemScopeSelector.includes(needle),
      `Card Item Scope must cover ${needle}`,
    );
  }
  assert.ok(
    /\.card[^\]]*\)[^,]*\*/.test(itemScopeSelector),
    "Card Item Scope targets descendants of the panel, not the panel itself",
  );
  assert.equal(
    collapse(itemScopeRule.style.getPropertyValue("--glass-border")),
    "var(--item-glass-border)",
  );
  assert.equal(
    itemScopeRule.style.getPropertyValue("--action-btn-bg").replace(/\s+/g, " ").replace(/,\s*/g, ", ").trim(),
    "color-mix(in srgb, var(--item-glass-bg) 92%, transparent 8%)",
  );
});

test("all 6 reported opaque widget selectors read surface-opacity and surface-blur-factor tokens", () => {
  // 1. Fasting bar is an item like .prayer-item; its badge and track are controls inside it.
  assertRule(".fasting-bar", {
    background: "var(--glass-bg)",
    border: "1px solid transparent",
  });
  assert.equal(
    ruleFor(".fasting-bar").style.getPropertyValue("background"),
    ruleFor(".prayer-item").style.getPropertyValue("background"),
    "fasting bar and prayer item share the item glass tier",
  );
  assertRule(".fasting-bar__badge", {
    background: "var(--surface-inset)",
    border: "1px solid var(--surface-border-subtle)",
  });
  assertRule(".fasting-bar__track", {
    background: "var(--surface-inset)",
    border: "1px solid var(--surface-border-subtle)",
  });

  // 2. Search bar input (resting scales by --surface-opacity; focus remains visible)
  const searchInput = ruleFor(".search-bar-input");
  assert.ok(searchInput, "no .search-bar-input rule");
  assert.match(searchInput.style.getPropertyValue("background"), /var\(--item-opacity-factor\)/);
  assert.match(searchInput.style.getPropertyValue("border"), /var\(--item-opacity-factor\)/);
  assertRule(".todo-input", {
    background: "var(--glass-bg)",
    border: "1px solid var(--glass-border)",
  });

  // 3. Search bar buttons
  const searchBtn = ruleFor(".search-bar-btn");
  assert.ok(searchBtn, "no .search-bar-btn rule");
  assert.equal(collapse(searchBtn.style.getPropertyValue("background")), "var(--surface-control)");
  assert.match(searchBtn.style.getPropertyValue("border"), /var\(--item-opacity-factor\)/);

  // 4. Flashcard flip/study card
  const flashcard = ruleFor(".flashcard-flip-card");
  assert.ok(flashcard, "no .flashcard-flip-card rule");
  assert.equal(collapse(flashcard.style.getPropertyValue("background")), "var(--glass-bg)");
  assert.equal(
    collapse(flashcard.style.getPropertyValue("border-color")),
    "var(--surface-border-subtle)",
  );
  assert.match(
    flashcard.style.getPropertyValue("backdrop-filter"),
    /var\(--surface-blur-factor,\s*1\)/,
  );

  // 5. Pocket Quran size controls, controls bar, and main wrapper
  assertRule(".pocket-quran-size-controls", {
    background: "var(--surface-control)",
  });
  const pqControlsRules = stylesheetRules().filter(
    (rule) => rule.selectorText && collapse(rule.selectorText) === ".pocket-quran-controls",
  );
  const pqControls = pqControlsRules.find(
    (rule) => rule.style.getPropertyValue("background").trim().length > 0,
  );
  assert.ok(pqControls, "no .pocket-quran-controls surface rule");
  assert.equal(
    collapse(pqControls.style.getPropertyValue("background")),
    "var(--surface-inset-strong)",
  );
  assert.match(
    pqControls.style.getPropertyValue("backdrop-filter"),
    /var\(--surface-blur-factor,\s*1\)/,
  );
  const pqMain = ruleFor(".pocket-quran-main");
  assert.ok(pqMain, "no .pocket-quran-main rule");
  assert.equal(collapse(pqMain.style.getPropertyValue("background")), "transparent");
  assert.match(
    pqMain.style.getPropertyValue("backdrop-filter"),
    /var\(--surface-blur-factor,\s*1\)/,
  );

  // 6. Pocket Quran ayah & content
  const pqContent = ruleFor(".pocket-quran-content");
  assert.ok(pqContent, "no .pocket-quran-content rule");
  assert.match(
    pqContent.style.getPropertyValue("backdrop-filter"),
    /var\(--surface-blur-factor,\s*1\)/,
  );
  const pqAyah = ruleFor(".pocket-quran-ayah");
  assert.ok(pqAyah, "no .pocket-quran-ayah rule");
  assert.equal(
    collapse(pqAyah.style.getPropertyValue("background")),
    "var(--surface-inset-strong)",
  );
  assert.match(
    pqAyah.style.getPropertyValue("backdrop-filter"),
    /var\(--surface-blur-factor,\s*1\)/,
  );
});

const PORTAL_COMPONENT_RULES = [
  ["#pocketQuranSurahList, #pocketQuranAyahList", {
    background: "var(--surface-inset)",
    color: "var(--text-primary)",
  }],
  [".pq-translation-item:hover, .pq-translation-item:focus-visible", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".pq-translation-item.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".pq-bookmark-category:hover", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".pq-bookmark-category.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".adhkar-set-item:hover", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".adhkar-set-item.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".flashcard-set-item:hover", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".flashcard-set-item.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".adhkar-lang-item:hover", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".adhkar-lang-item.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".content-search-result:hover, .content-search-result:focus-within", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
  }],
  [".pq-search-input", {
    background: "var(--surface-control)",
    border: "1px solid var(--glass-border)",
    color: "var(--text-primary)",
  }],
  [".pq-search-input::placeholder", {
    color: "var(--text-placeholder)",
    opacity: "0.78",
  }],
  [".pq-search-input:hover, .pq-search-input:focus-visible", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--accent-surface-text)",
    "box-shadow": "0 0 0 2px var(--component-highlight-border), var(--component-highlight-shadow)",
  }],
  [".pq-search-submit-btn", {
    background: "var(--accent-surface-bg)",
    border: "1px solid var(--accent-surface-border)",
    color: "var(--accent-surface-text)",
    "box-shadow": "var(--accent-surface-shadow)",
  }],
  [".pq-search-submit-btn:hover:not(:disabled), .pq-search-submit-btn:focus-visible", {
    background: "var(--accent-surface-bg-hover)",
    "border-color": "var(--accent-surface-border)",
    color: "var(--accent-surface-text)",
    "box-shadow": "var(--accent-surface-shadow)",
  }],
  [".pq-search-submit-btn:active:not(:disabled)", {
    background: "var(--accent-surface-bg)",
    "border-color": "var(--accent-surface-border)",
    color: "var(--accent-surface-text)",
    "box-shadow": "var(--accent-surface-shadow)",
  }],
  [".adhkar-set-page-btn:hover:not(:disabled), .adhkar-set-page-btn:focus-visible", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
    "box-shadow": "var(--component-highlight-shadow)",
  }],
  [".adhkar-set-page-btn.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
    "box-shadow": "var(--component-highlight-shadow)",
  }],
  [".pq-bookmark-page-btn:hover:not(:disabled), .pq-bookmark-page-btn:focus-visible", {
    background: "var(--component-highlight-bg-hover)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
    "box-shadow": "var(--component-highlight-shadow)",
  }],
  [".pq-bookmark-page-btn.active", {
    background: "var(--component-highlight-active-bg)",
    "border-color": "var(--component-highlight-border)",
    color: "var(--on-primary-text)",
    "box-shadow": "var(--component-highlight-shadow)",
  }],
];

test("portaled surfaces read the root component opacity highlights and resting surface tokens", () => {
  for (const [selector, declarations] of PORTAL_COMPONENT_RULES) {
    assertRule(selector, declarations);
  }
});

test("the rich-text toolbar follows the item/hover/popover conventions like every other card widget", () => {
  // The toolbar box is an item: it reads the inset token (Item Opacity).
  assertRule(".notes-toolbar.ql-toolbar.ql-snow", {
    background: "var(--glass-bg)",
    border: "1px solid var(--glass-border)",
  });
  // Its buttons have no resting surface, matching .notes-tool-btn.
  assertRule(".notes-tool-btn", { background: "transparent", border: "1px solid transparent" });
  // Hover/active go through the theme highlight tokens, not Quill's #06c.
  const quillHover = ruleFor(
    ".notes-toolbar.ql-toolbar.ql-snow button:hover, .notes-toolbar.ql-toolbar.ql-snow button:focus, .notes-toolbar.ql-toolbar.ql-snow button.ql-active, .notes-toolbar.ql-toolbar.ql-snow .ql-picker-label:hover, .notes-toolbar.ql-toolbar.ql-snow .ql-picker-label:focus, .notes-toolbar.ql-toolbar.ql-snow .ql-picker-label.ql-active",
  );
  assert.ok(quillHover, "no Quill hover override rule");
  assert.equal(quillHover.style.getPropertyValue("color"), "var(--accent-gold-light)");
  // Popovers are overlays: they read the modal surface like every other dropdown.
  const picker = ruleFor(".notes-toolbar.ql-toolbar.ql-snow .ql-picker-options");
  assert.equal(picker.style.getPropertyValue("background"), "var(--modal-surface-bg)");
  assert.equal(
    ruleFor(".sticky-note-dropdown").style.getPropertyValue("background"),
    picker.style.getPropertyValue("background"),
    "Quill picker and sticky-note dropdown share one popover background",
  );
});

test("resting containers moved off highlights follow --surface-inset and --surface-control", () => {
  assertRule(".weather-main", { background: "var(--glass-bg)" });
  assertRule(".weather-details", { background: "var(--glass-bg)" });
  assertRule(".notes-toolbar.ql-toolbar.ql-snow", {
    background: "var(--glass-bg)",
    border: "1px solid var(--glass-border)",
  });
  assertRule(".next-prayer", {
    background: "var(--glass-bg)",
    border: "1px solid var(--glass-border)",
    color: "var(--text-primary)",
  });
  assertRule(".pocket-quran-surah-item", {
    background: "var(--surface-control)",
    border: "1px solid var(--glass-border)",
    color: "var(--text-primary)",
  });
  assertRule(".pocket-quran-ayah-option", {
    background: "var(--surface-control)",
    border: "1px solid var(--glass-border)",
    color: "var(--text-primary)",
  });
});
