"""Run with Python Playwright, Chrome and both dev servers: python client/tests/host_wake_lock.py VITE_URL"""

import sys

from playwright.sync_api import sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page.add_init_script("""
        window.locks = [];
        const request = navigator.wakeLock.request.bind(navigator.wakeLock);
        navigator.wakeLock.request = async type => {
          const lock = await request(type);
          locks.push(lock);
          return lock;
        };
    """)
    def check_lock():
        assert page.evaluate("locks.length === 1 && !locks[0].released"), page.url

    page.goto(sys.argv[1].rstrip("/") + "/#/host")
    page.get_by_text("Try sample clues").wait_for()
    page.wait_for_function("locks.length > 0")
    check_lock()
    page.get_by_role("link", name="New game").tap()
    page.get_by_role("link", name="Back to host").wait_for()
    check_lock()
    page.get_by_role("link", name="Back to host").tap()
    page.get_by_text("Try sample clues").wait_for()
    check_lock()
    page.evaluate("location.hash = '#/'")
    page.wait_for_function("locks[0].released")
    browser.close()
