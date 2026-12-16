import { RECIPE_FORMAT_RULES, RECIPE_FIELDS } from './_recipeFormat.js'
import { handleCors, requireUser, claimImport, recordImportCost } from './_auth.js'
import { pageTitle, looksBlocked, importTextFromHtml } from './_jsonLd.js'

export default async function handler(req, res) {
  if (handleCors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireUser(req, res))) return

  const { url, page } = req.body
  if (!url) return res.status(400).json({ error: 'URL required' })

  try {
    let text = ''
    let sourceSteps = 0

    // Substack: use their API to get full post content without needing JS rendering
    const substackMatch = url.match(/https?:\/\/([^/]+)\/p\/([^/?]+)/)
    if (substackMatch && url.includes('substack.com')) {
      const subdomain = substackMatch[1]
      const slug = substackMatch[2]
      const apiUrl = `https://${subdomain}/api/v1/posts/${slug}`
      const apiRes = await fetch(apiUrl, {
        headers: { 'Accept': 'application/json' }
      })
      const apiData = await apiRes.json()
      const bodyHtml = apiData.body_html || apiData.truncated_body_text || ''
      text = bodyHtml
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60000)
    } else if (page && typeof page.text === 'string' && page.text.trim()) {
      // The iPhone app already read the page from the user's phone (sites like
      // NYT and Food Network turn our server away but let phones in)
      text = page.text.slice(0, 60000)
      sourceSteps = Number(page.sourceSteps) || 0
      console.log('extract-recipe-url', JSON.stringify({ host: new URL(url).hostname, readOnPhone: true, chars: text.length }))
    } else {
      // Generic fetch for all other URLs
      const pageRes = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        }
      })
      const html = await pageRes.text()
      const read = importTextFromHtml(html)
      // Private note in the Vercel logs so we can see what each site sent back
      console.log('extract-recipe-url', JSON.stringify({
        host: new URL(url).hostname,
        status: pageRes.status,
        bytes: html.length,
        title: pageTitle(html),
        foundRecipeData: !!read.recipeData,
      }))
      // The site turned our server away (like NYT and Food Network): say so, skip the AI call
      if (!read.recipeData && looksBlocked(pageRes.status, html)) {
        return res.status(200).json({ error: true, blocked: true, message: 'site blocked' })
      }
      text = read.text
      sourceSteps = read.sourceSteps
    }

    const claim = await claimImport(req, res, 'url')
    if (!claim) return

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 8000,
        messages: [{
          role: 'user',
          content: `Extract the recipe from this webpage content. Return JSON only, no markdown, no explanation. Use these exact fields: ${RECIPE_FIELDS}. If a field is not found, use empty string. If there is no recipe on this page, return {"error": "no recipe found"}.

${RECIPE_FORMAT_RULES}

Page content:
${text}`
        }]
      })
    })

    const data = await response.json()
    await recordImportCost(req, claim, data)
    if (data.stop_reason === 'max_tokens') console.warn('extract-recipe-url hit max_tokens', url)
    const raw = data.content?.[0]?.text || ''
    const clean = raw.replace(/```json|```/g, '').trim()
    const parsed = JSON.parse(clean)

    if (parsed.error) {
      return res.status(200).json({ error: true, message: parsed.error })
    }

    // source_steps lets the app spot imports that came back with fewer steps than the page has
    res.status(200).json({ ...parsed, source_steps: sourceSteps })
  } catch (e) {
    console.error('extract-recipe-url failed', url, e.message)
    res.status(500).json({ error: true, message: e.message })
  }
}