// The plain pages (/about, /jamboard-alternative) are listed in four places: their HTML
// files, the build inputs (vite.config.ts), the CloudFront router (infra/template.yaml)
// and the sitemap. A page missing from one of them is built but never served, or served
// but never found: check they agree, and that each page can stand on its own in search
// results and link previews.

import viteConfig from '../../vite.config.ts?raw'
import sitemap from '../../public/sitemap.xml?raw'
import robots from '../../public/robots.txt?raw'
import template from '../../../infra/template.yaml?raw'

const SITE = 'https://grooveboard.online'

const html = import.meta.glob<string>(['../../index.html', '../../*/index.html'], {
  query: '?raw', import: 'default', eager: true,
})
const pageHtml = (name: string) => html[name ? `../../${name}/index.html` : '../../index.html']

const sitePages = [.../SITE_PAGES = \[([^\]]*)\]/.exec(viteConfig)![1].matchAll(/'([^']+)'/g)].map(m => m[1])
const routerPages = [.../var pages = \{([^}]*)\}/.exec(template)![1].matchAll(/'\/([^']+)'/g)].map(m => m[1])
const sitemapPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace(SITE, ''))

const doc = (source: string) => new DOMParser().parseFromString(source, 'text/html')

describe('site pages', () => {
  it('lists the same pages in the build, the CloudFront router and the sitemap', () => {
    expect(sitePages.length).toBeGreaterThan(0)
    expect(routerPages.sort()).toEqual([...sitePages].sort())
    expect(sitemapPaths.sort()).toEqual(['/', ...sitePages.map(p => `/${p}`)].sort())
  })

  it.each(['', ...sitePages.map(String)])('/%s has a title, description, canonical and preview', name => {
    const source = pageHtml(name)
    expect(source, `${name}/index.html`).toBeTypeOf('string')
    const d = doc(source)
    const url = `${SITE}/${name}`
    expect(d.title.length).toBeGreaterThan(10)
    expect(d.title.length).toBeLessThanOrEqual(70)
    const description = d.querySelector('meta[name=description]')?.getAttribute('content') ?? ''
    expect(description.length).toBeGreaterThan(50)
    expect(description.length).toBeLessThanOrEqual(170)
    expect(d.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe(url)
    expect(d.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(url)
    expect(d.querySelector('meta[property="og:image"]')?.getAttribute('content')).toBe(`${SITE}/og-image.png`)
  })

  it('starts boards from the plain pages through /new, since / is the landing page', () => {
    for (const name of sitePages) {
      const starts = [...doc(pageHtml(name)).querySelectorAll<HTMLAnchorElement>('a.site-cta')]
      expect(starts.length, name).toBeGreaterThan(0)
      for (const a of starts) expect(a.getAttribute('href'), `${name}: ${a.textContent}`).toBe('/new')
    }
  })

  it('gives each plain page one heading, with no app script', () => {
    for (const name of sitePages) {
      const d = doc(pageHtml(name))
      expect(d.querySelectorAll('h1')).toHaveLength(1)
      expect(d.querySelector('script[src]')).toBeNull()
    }
  })

  it('keeps boards out of search results, and crawlers from starting them', () => {
    // Boards are at the top of the site: only what is listed may be crawled.
    expect(robots).toMatch(/^Disallow: \/$/m)
    const allowed = [...robots.matchAll(/^Allow: (.+)$/gm)].map(m => m[1])
    expect(allowed.filter(a => !a.endsWith('$'))).toEqual(['/assets/'])
    for (const path of sitemapPaths) expect(allowed).toContain(`${path}$`)
    expect(allowed).not.toContain('/new$')
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`)
  })
})
