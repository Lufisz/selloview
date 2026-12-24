"""Browser QA of the real TV and owner pages, on the real server with a synthetic store."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import Error, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
CHROME = os.environ.get('CHROME')
OUTPUT = Path(os.environ.get('QA_OUTPUT', str(Path(tempfile.gettempdir()) / 'selloview-qa')))
OUTPUT.mkdir(parents=True, exist_ok=True)
TV_SIZES = [(960, 540), (1024, 768), (1280, 720), (1366, 768), (1920, 1080), (2560, 1080), (3840, 2160)]
OWNER_WIDTHS = [360, 390, 768, 1440, 1920]
LATEST_ORDERS = 8
LARGEST_GOAL = '10000000000'

# A TV cannot scroll and its panels hide what does not fit, so each element is compared with the
# panel that would cut it off.
FIND_CUT_OFF = """(selector) => {
    const problems = [];
    const elements = document.querySelectorAll(selector);
    if (elements.length === 0) problems.push('nothing to check');
    for (const element of elements) {
        const box = element.getBoundingClientRect();
        const panel = element.parentElement.closest('.orders-scroll, .orders-panel, .attention-panel, .metric, .board');
        const limit = panel.getBoundingClientRect();
        const fits =
            box.left >= Math.max(0, limit.left) - 1 &&
            box.top >= Math.max(0, limit.top) - 1 &&
            box.right <= Math.min(innerWidth, limit.right) + 1 &&
            box.bottom <= Math.min(innerHeight, limit.bottom) + 1 &&
            (element.clientWidth === 0 || element.scrollWidth <= element.clientWidth + 1);
        if (!fits) problems.push(`"${element.textContent.trim().slice(0, 40)}" is cut off`);
    }
    return problems;
}"""


def start_app():
    process = subprocess.Popen(
        ['node', 'tests/qa/app-fixture.mjs'], cwd=ROOT, stdout=subprocess.PIPE, text=True
    )
    line = process.stdout.readline()
    if not line:
        raise SystemExit('The app did not start; its error is above.')
    return process, json.loads(line)


def run_checks(browser, app, problems):
    origin = app['origin']

    def open_page(path, cookies):
        context = browser.new_context(reduced_motion='reduce')
        context.add_cookies([{'name': name, 'value': value, 'url': origin} for name, value in cookies.items()])
        page = context.new_page()
        page.on('pageerror', lambda error: problems.append(f'{path}: {error}'))
        page.on('request', lambda request: None if request.url.startswith((origin, 'data:')) else problems.append(f'{path}: request to {request.url}'))
        page.goto(origin + path)
        return page

    def check_tv(page, name, selector):
        for width, height in TV_SIZES:
            page.set_viewport_size({'width': width, 'height': height})
            problems.extend(f'{name} {width}x{height}: {problem}' for problem in page.evaluate(FIND_CUT_OFF, selector))
            page.screenshot(path=str(OUTPUT / f'{name}-{width}x{height}.png'))

    def check_owner(page, name):
        for width in OWNER_WIDTHS:
            page.set_viewport_size({'width': width, 'height': 900})
            if page.evaluate('document.documentElement.scrollWidth > innerWidth'):
                problems.append(f'{name} {width}px: wider than the window')
            if page.evaluate("[...document.querySelectorAll('.orders-scroll')].some(e => e.scrollWidth > e.clientWidth)"):
                problems.append(f'{name} {width}px: the orders table needs sideways scrolling')
            page.screenshot(path=str(OUTPUT / f'{name}-{width}.png'), full_page=True)

    sign_in = open_page('/app', {})
    sign_in.locator('#owner-email').wait_for()
    check_owner(sign_in, 'owner-sign-in')

    tv = open_page('/tv', {})
    tv.locator('.tv-code').wait_for()
    check_tv(tv, 'tv-waiting', '.tv-card > *')

    owner = open_page('/app', app['ownerCookies'])
    owner.locator('.owner-board .metric-value').first.wait_for()
    owner.locator('#owner-screen-code').fill(tv.locator('.tv-code').inner_text())
    owner.locator('#owner-screen-name').fill('Office TV')
    owner.get_by_role('button', name='Approve this screen').click()
    owner.locator('.screen-item').wait_for()
    check_owner(owner, 'owner-workspace')

    tv.locator('.board-tv .metric-value').first.wait_for()
    tv.locator('.board-logo').evaluate('image => image.decode()')  # fails when it cannot be drawn
    orders = tv.locator('.orders-panel tbody tr').count()
    if orders != LATEST_ORDERS:
        problems.append(f'tv-board: {orders} latest orders instead of {LATEST_ORDERS}')
    check_tv(tv, 'tv-board', '.metric-value, .orders-panel tr, .orders-panel td, .attention-item, .revenue-chart, .board-footnote')

    owner.locator('#owner-weekly-goal').fill(LARGEST_GOAL)
    owner.get_by_role('button', name='Save for this workspace').click()
    owner.locator('.owner-board .goal-metric').wait_for()
    check_owner(owner, 'owner-goal')
    tv.locator('.goal-metric').wait_for()
    check_tv(tv, 'tv-goal', '.metric-value, .goal-values > span, .progress-track, .attention-item, .board-footnote')


def save_open_pages(browser):
    pages = [page for context in browser.contexts for page in context.pages]
    for number, page in enumerate(pages, start=1):
        page.screenshot(path=str(OUTPUT / f'failed-{number}.png'))


def main():
    process, app = start_app()
    problems = []
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=CHROME, headless=True)
            try:
                run_checks(browser, app, problems)
            except Error as error:
                problems.append(str(error))
                save_open_pages(browser)
            browser.close()
    finally:
        process.terminate()
        process.wait(timeout=20)
    if problems:
        raise SystemExit('\n'.join(problems))
    print(f'A TV was paired and fits {len(TV_SIZES)} screen sizes; the owner page fits {len(OWNER_WIDTHS)} widths.')


if __name__ == '__main__':
    main()
