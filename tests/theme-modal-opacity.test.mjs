/**
 * Modal Opacity: the theme panel slider that moves modal panels only. It sits
 * directly under Component Opacity, starts at 97%, and reaches the page as the
 * --modal-opacity alpha alone, so the backdrop a modal floats over stays put.
 * Read from the real index.html: the stub DOM answers getElementById for every
 * id, so it cannot show what the page actually declares.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  assertRootDeclaration,
  collapse,
  loadPageDom,
  repoRoot,
  stylesheetRules,
} from "./harness.mjs";

const SCRIPTS = [
  "js/settings-registry.js",
  "js/theme-tokens.js",
  "js/base-manager.js",
  "js/settings/index.js",
  "js/settings/theme-panel.js",
  "js/themes.js",
];

/** index.html parsed, then the scripts these assertions drive evaluated into it. */
function bootPage(theme = {}) {
  const document = loadPageDom("index.html");
  const window = document.defaultView;
  for (const relPath of SCRIPTS) {
    window.eval(fs.readFileSync(path.join(repoRoot, relPath), "utf8"));
  }
  const saved = [];
  const themes = new window.ThemeManager({
    getSettings: () => ({ theme }),
    saveSettings: (settings) => saved.push(settings),
  });
  return { document, window, themes, saved };
}

test("the opacity groups run Component, Item, Card Glass, Modal in the Themes panel, at 0/100/50/97%", () => {
  const { document } = bootPage();
  const modalGroup = document.getElementById("themeModalOpacityGroup");
  const itemGroup = document.getElementById("themeItemOpacityGroup");
  const glassGroup = document.getElementById("themeGlassOpacityGroup");
  const scrollbarGroup = document.getElementById("themeScrollbarOpacityGroup");

  assert.equal(
    itemGroup.previousElementSibling,
    document.getElementById("themeComponentOpacityGroup"),
  );
  assert.equal(scrollbarGroup.previousElementSibling, itemGroup);
  assert.equal(glassGroup.previousElementSibling, scrollbarGroup);
  assert.equal(modalGroup.previousElementSibling, glassGroup);
  assert.equal(
    scrollbarGroup.querySelector(".setting-label").textContent.trim(),
    "Scrollbar Opacity",
  );
  assert.equal(
    document.getElementById("themeScrollbarOpacity").value,
    "100",
  );
  assert.equal(
    document.getElementById("themeScrollbarOpacityValue").textContent.trim(),
    "100%",
  );
  assert.equal(
    glassGroup.querySelector(".setting-label").textContent.trim(),
    "Card Glass Opacity",
  );
  assert.equal(
    itemGroup.querySelector(".setting-label").textContent.trim(),
    "Item Opacity",
  );
  assert.equal(
    itemGroup.querySelector(".setting-hint").textContent.replace(/\s+/g, " ").trim(),
    "Controls the inputs, chips, badges, and bars inside main grid cards, independently of Component Opacity.",
  );
  assert.equal(document.getElementById("themeItemOpacity").value, "100");
  assert.equal(
    document.getElementById("themeItemOpacityValue").textContent.trim(),
    "100%",
  );

  assert.equal(
    modalGroup.querySelector(".setting-label").textContent.trim(),
    "Modal Opacity",
  );

  const slider = document.getElementById("themeModalOpacity");
  assert.equal(slider.type, "range");
  assert.equal(slider.value, "97");
  assert.equal(slider.closest(".setting-group"), modalGroup);
  assert.equal(
    document.getElementById("themeModalOpacityValue").textContent.trim(),
    "97%",
  );
});

test("the theme manager starts at 97 and a saved value wins", () => {
  assert.equal(bootPage().themes.getModalOpacity(), 97);
  assert.equal(bootPage({ modalOpacity: 55 }).themes.getModalOpacity(), 55);
});

test("setting modal opacity writes the root alpha, clamps, and saves", () => {
  const { window, themes, saved } = bootPage();
  const root = window.document.documentElement;

  themes.setModalOpacity(42);
  assert.equal(themes.getModalOpacity(), 42);
  assert.equal(root.style.getPropertyValue("--modal-opacity"), "42%");
  assert.equal(saved.at(-1).theme.modalOpacity, 42);

  themes.setModalOpacity(150);
  assert.equal(themes.getModalOpacity(), 100);
  assert.equal(root.style.getPropertyValue("--modal-opacity"), "100%");
});

test("modal opacity leaves the overlay backdrop alone", () => {
  const { document, themes } = bootPage();
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  document.body.appendChild(overlay);

  themes.setModalOpacity(30);
  assert.equal(overlay.getAttribute("style"), null);
});

test("the panel clamps the slider and writes its readout", () => {
  const { document, window } = bootPage();
  const self = {
    themeModalOpacity: document.getElementById("themeModalOpacity"),
    themeModalOpacityValue: document.getElementById("themeModalOpacityValue"),
  };

  self.themeModalOpacity.value = "150";
  window.SettingsManager.prototype.updateThemeModalOpacityLabel.call(self);
  assert.equal(self.themeModalOpacity.value, "100");
  assert.equal(self.themeModalOpacityValue.textContent, "100%");
});

test("modal panels, confirmation dialogs, context menus, sticky headers, and popovers use --modal-surface-bg", () => {
  const css = fs.readFileSync(path.join(repoRoot, "css/styles.css"), "utf8");
  const popupCss = fs.readFileSync(
    path.join(repoRoot, "css/popup.css"),
    "utf8",
  );

  assertRootDeclaration("--modal-opacity", "97%");
  assertRootDeclaration("--modal-gradient-start-opacity", "var(--modal-opacity)");
  assertRootDeclaration(
    "--modal-gradient-end-opacity",
    "min(100%, calc(var(--modal-opacity) + 3%))",
  );
  assertRootDeclaration("--modal-popover-bg", "var(--modal-surface-bg)");
  assert.match(css, /--modal-surface-bg:[^;]*var\(--modal-opacity\)/);

  const hasBackgroundSurface = (selector) => {
    const wanted = collapse(selector);
    return stylesheetRules().some((rule) => {
      if (!rule.selectorText) return false;
      const parts = rule.selectorText.split(",").map((part) => collapse(part));
      return (
        parts.includes(wanted) &&
        collapse(rule.style.getPropertyValue("background")) ===
          "var(--modal-surface-bg)"
      );
    });
  };

  for (const selector of [
    ".blur-settings-popup",
    ".pq-bookmark-modal-content",
    ".flashcard-set-modal-content",
    ".adhkar-set-modal-content",
    ".adhkar-lang-modal-content",
    ".delete-confirm-content",
    ".notes-table-context-menu",
    ".pq-translation-lang-header",
    ".adhkar-editor-table thead",
    ".sticky-note-dropdown",
    ".sticky-note-dropdown::after",
    ".header-glow-popover",
    ".pq-recitation-controls.pq-recitation-controls-floating",
    ".editor-detach-modal-content",
    ".notes-toolbar.ql-toolbar.ql-snow .ql-picker-options",
    ".notes-editor.notes-editor-quill.ql-container.ql-snow .ql-tooltip",
    ".notes-url-prompt-modal .modal-header",
  ]) {
    assert.ok(
      hasBackgroundSurface(selector),
      `${selector} must declare background: var(--modal-surface-bg)`,
    );
  }

  assert.match(
    popupCss,
    /\.popup-pq-modal-content\s*\{[^}]*background:\s*var\(--modal-surface-bg\);/,
    ".popup-pq-modal-content in css/popup.css must use var(--modal-surface-bg)",
  );
});
