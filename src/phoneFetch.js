// In the iPhone app, read a recipe page from the user's own phone.
// Some sites (NYT Cooking, Food Network) turn away visits from servers but let
// phones in, so the phone fetches the page and hands the recipe text to the AI
// importer. On the website this does nothing (browsers don't allow it).
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { importTextFromHtml, looksBlocked, pageImage } from '../api/_jsonLd.js'

// Returns { text, sourceSteps, hasRecipeData, image } or null if the phone
// couldn't get a real page (website, offline, blocked, timeout)
export async function readPageOnPhone(url) {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const res = await CapacitorHttp.get({
      url,
      headers: {
        'User-Agent': navigator.userAgent,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': navigator.language || 'en-US',
      },
      responseType: 'text',
      connectTimeout: 10000,
      readTimeout: 15000,
    })
    const html = typeof res.data === 'string' ? res.data : ''
    if (!html || res.status >= 400 || looksBlocked(res.status, html)) return null
    const { text, sourceSteps, recipeData } = importTextFromHtml(html)
    if (!text) return null
    return { text, sourceSteps, hasRecipeData: !!recipeData, image: pageImage(html) }
  } catch {
    return null
  }
}
