import asyncio
from typing import Any

from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig


SUBPAGE_KEYWORDS = (
    "schedule", "timeline", "deadline", "dates", "faq", "rules",
    "apply", "register", "eligibility", "prize", "contact", "process",
    "requirements", "submission", "details", "about", "internship", "job",
)


async def crawl_page(url: str) -> dict[str, Any]:
    browser_cfg = BrowserConfig(headless=True, verbose=False)
    run_cfg = CrawlerRunConfig(
        cache_mode=CacheMode.BYPASS,
        exclude_external_links=True,
        exclude_social_media_links=True,
        wait_until="networkidle",
        page_timeout=25000,
        delay_before_return_html=2.0,
        scan_full_page=True,
    )
    async with AsyncWebCrawler(config=browser_cfg) as crawler:
        result = await crawler.arun(url=url, config=run_cfg)
        return {
            "url": url,
            "markdown": result.markdown or "",
            "links": list((result.links or {}).get("internal", [])),
        }


def filter_subpage_links(main_url: str, links: list[dict]) -> list[str]:
    scored: list[tuple[int, str]] = []
    seen: set[str] = set()
    base = main_url.split("?")[0].rstrip("/")

    for link in links:
        href = (link.get("href") or "").split("#")[0].strip()
        if not href:
            continue
        clean = href.split("?")[0].rstrip("/")
        if clean in seen or clean == base:
            continue
        seen.add(clean)

        lower = clean.lower()
        # Exclude generic category/listing pages on big job boards
        if lower.rstrip("/").endswith(("/job", "/jobs", "/internship", "/internships")):
            continue

        score = sum(1 for kw in SUBPAGE_KEYWORDS if kw in lower)
        if score > 0:
            scored.append((score, href))

    scored.sort(reverse=True)
    return [href for _, href in scored[:3]]


async def crawl_event_site(url: str, max_subpages: int = 3) -> list[dict[str, str]]:
    main = await crawl_page(url)
    pages = [{"url": main["url"], "markdown": main["markdown"]}]

    sub_links = filter_subpage_links(url, main["links"])
    for link in sub_links[:max_subpages]:
        try:
            sub = await crawl_page(link)
            if sub["markdown"]:
                pages.append({"url": sub["url"], "markdown": sub["markdown"]})
        except Exception:
            continue

    return pages