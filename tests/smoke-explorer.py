"""Run via: npm run build && node tests/catalog-server-smoke.mjs --browser
Requires Python Playwright and Chromium (CHROMIUM_EXECUTABLE may override).
Exercises the built app with a benign offline fixture; no external skill is run.
"""
import os
import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE") or None)
    page = browser.new_page(viewport={"width": 960, "height": 760})
    requests, errors = [], []
    page.on("request", lambda req: requests.append(req.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    page.goto(base)
    inspect = page.get_by_role("button", name="Inspect SKILL.md")
    expect(inspect).to_have_count(2)
    assert not any('/api/skills/manual/' in req for req in requests)
    assert any('view=cards' in req for req in requests)
    page.locator("#skill-search-input").fill("Example")
    page.wait_for_function("() => performance.getEntriesByType('resource').some(x=>x.name.includes('search=Example'))")
    expect(inspect).to_have_count(2)
    inspect.first.click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_text("This is a harmless fixture.", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    inspect.nth(1).click()
    expect(dialog.get_by_text("Second fixture documentation.", exact=True)).to_be_visible()
    expect(dialog.get_by_text('This is a harmless fixture.', exact=True)).to_have_count(0)
    dialog.get_by_role("button", name="Close").click()
    page.route("**/api/skills/manual/entry", lambda route: route.fulfill(status=503,body="test outage"), times=1)
    inspect.first.click()
    expect(dialog.get_by_role("alert")).to_be_visible()
    dialog.get_by_role("button", name="Retry").click()
    expect(dialog.get_by_text("This is a harmless fixture.", exact=True)).to_be_visible()
    assert not errors, errors
    browser.close()
    print("PASS: rendered catalog, metadata-only search, same-name exact manuals, Escape, close, error and retry")
