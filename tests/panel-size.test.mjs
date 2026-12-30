import { test } from "node:test";
import assert from "node:assert/strict";
import {
  panelBounds,
  panelHeight,
  DEFAULT_PANEL_HEIGHT,
} from "../apps/desktop/src/core/panel-size.ts";

test("instrument height is bounded by the workspace and keeps a drawing area", () => {
  for (const workspace of [360, 440, 700, 1000]) {
    const bounds = panelBounds(workspace, 44, 8);
    assert.ok(bounds.min <= bounds.max);
    assert.equal(panelHeight(-50, bounds), bounds.min);
    assert.equal(panelHeight(10000, bounds), bounds.max);
    assert.ok(workspace - bounds.max - 44 - 16 >= 160);
    const value = panelHeight(300, bounds);
    assert.ok(value >= bounds.min && value <= bounds.max);
  }
  const large = panelBounds(1000, 44, 8),
    small = panelBounds(440, 44, 8);
  const preference = 500;
  assert.equal(panelHeight(preference, large), 500);
  assert.equal(panelHeight(preference, small), small.max);
  assert.equal(
    panelHeight(preference, large),
    500,
    "a small window must not erase the chosen height",
  );
  assert.equal(panelHeight(NaN, large), DEFAULT_PANEL_HEIGHT);
});
