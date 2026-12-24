import SectionTextarea from './SectionTextarea'
import { ShareToFeedToggle } from './ui'
import { TagPicker } from './CookTagParts'
import CookDateField from './CookDateField'
import { cookedAtFor } from './cookDates'
import { saveCookTags } from './cookTags'
import { openLink } from './openLink'
import { maybeAskForRating } from './rating'
import { useState, useEffect, useRef } from 'react'
import { supabase } from './supabase'
import { canonicalIdFor, findByLink } from './recipeLink'
import { apiPost } from './api'
import { importRecipeFromUrl, friendlySiteName } from './importUrl'
import { IconCamera, IconCheck, IconChevronLeft, IconX } from './icons'
import { PRESET_TAGS, tagChoices, addTag, hasTag, tagKey } from './tags'
import { tap, success } from './haptics'
import { missingStepsReason } from './recipeCheck'
import { shrinkImage } from './shrinkImage'
import { loadSaved, saveState, useSaveState, addDraftKey } from './savedState'
import { setBackGuard } from './backGuard'

const verdictOptions = [
  { value: 'would_make_again', label: 'Would Make Again', sub: 'A keeper', bg: '#EEF4E5', border: '#7A8C6E', color: '#4A5E42' },
  { value: 'it_was_fine', label: 'It Was Fine', sub: 'No regrets, no encore', bg: '#FBF0E6', border: '#E8A87C', color: '#C4713A' },
  { value: 'never_again', label: 'Never Again', sub: 'Duly noted', bg: '#F4E8E8', border: '#C47070', color: '#9B4040' },
]

const nuanceCategories = [
  { key: 'flavor', label: 'Flavor' },
  { key: 'effort', label: 'Effort vs. Reward' },
  { key: 'would_share', label: 'Would Share' },
  { key: 'true_to_recipe', label: 'True to Recipe' },
]


const loadingMessages = [
  'Reading your recipe...',
  'Identifying ingredients...',
  'Parsing the steps...',
  'Almost there...',
]

// Copy for the daily import limit card. limit = { cap, first_week, reset_at } from the server.
function importLimitCopy(limit) {
  // The number comes from Supabase (import_status), so this stays right when the limit changes
  const cap = limit?.cap || 40
  let when = 'tomorrow'
  if (limit?.reset_at) {
    const reset = new Date(limit.reset_at)
    const time = reset.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    when = reset.toDateString() === new Date().toDateString() ? `at ${time}` : `tomorrow at ${time}`
  }
  const rule = `To help keep Nom free while we grow, you can import ${cap} recipes a day from links and photos. Files from other recipe apps don't count. You can import again ${when}.`
  return {
    title: `You've used today's ${cap} imports`,
    body: limit?.first_week
      ? `We're so happy to have you in the Nom family, and it's exciting to see you building out your Cookbook! ${rule}`
      : `Thanks for building your Cookbook on Nom! ${rule}`,
  }
}

export default function AddRecipe({ session, onSave, onCancel, onOpenImport, startLogging = false, sharedUrl = null, onSharedTaken }) {
  const [mode, setMode] = useState('url')
  const [importIssue, setImportIssue] = useState(null) // { blocked, site } when a link can't be read
  const [importCheck, setImportCheck] = useState(null) // hints for the 'might be missing some steps' card
  const [stepsCheckDismissed, setStepsCheckDismissed] = useState(false)
  const [importLimit, setImportLimit] = useState(null) // { cap, first_week, reset_at } when today's imports are used up
  const [importsLeft, setImportsLeft] = useState(null) // for the "2 imports left today" heads-up
  const [url, setUrl] = useState(sharedUrl || '')
  const [loading, setLoading] = useState(false)
  const [loadingMsg, setLoadingMsg] = useState(loadingMessages[0])
  const [error, setError] = useState(null)
  const [recipe, setRecipe] = useState(null)
  const [duplicate, setDuplicate] = useState(null)
  const [photoPreview, setPhotoPreview] = useState(null)
  const photoInputRef = useRef(null)
  const reviewPhotoInputRef = useRef(null)
  const [reviewPhotoUploading, setReviewPhotoUploading] = useState(false)
  const cookPhotoInputRef = useRef(null)
  const [cookPhotoFiles, setCookPhotoFiles] = useState([])
  const [cookPhotoPreviews, setCookPhotoPreviews] = useState([])
  const [cookPhotoUploading, setCookPhotoUploading] = useState(false)

  // Verdict state
  const [verdict, setVerdict] = useState(null)
  const [manualLogCook, setManualLogCook] = useState(startLogging)
  const [availableTags, setAvailableTags] = useState(PRESET_TAGS)
  const [scores, setScores] = useState({ flavor: 0, effort: 0, would_share: 0, true_to_recipe: 0 })
  const [cookNotes, setCookNotes] = useState('')
  const [cookedOn, setCookedOn] = useState('') // the day they made it, '' = today
  const [shareToFeed, setShareToFeed] = useState(true)
  const [tagIds, setTagIds] = useState([])

  // Manual form fields
  const [title, setTitle] = useState('')
  const [sourceName, setSourceName] = useState('')
  const [cookTime, setCookTime] = useState('')
  const [prepTime, setPrepTime] = useState('')
  const [difficulty, setDifficulty] = useState('')
  const [ingredients, setIngredients] = useState('')
  const [instructions, setInstructions] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    fetchUserTags()
    refreshImportStatus()
  }, [])

  // ── Keep your place: save the draft on the phone so it survives iOS closing Nom ──
  const draftKey = addDraftKey(session.user.id)
  const [draftReady, setDraftReady] = useState(false)
  const [restoredDraft, setRestoredDraft] = useState(false)
  // Opened from the share sheet with a link: start fresh with that link instead of an old draft
  const fromShareRef = useRef(!!sharedUrl)
  useEffect(() => {
    if (fromShareRef.current) { setDraftReady(true); return }
    let cancelled = false
    loadSaved(draftKey).then(d => {
      if (cancelled) return
      if (d) {
        setMode(d.mode || 'url')
        setUrl(d.url || '')
        setRecipe(d.recipe || null)
        setImportCheck(d.importCheck || null)
        setStepsCheckDismissed(!!d.stepsCheckDismissed)
        setTitle(d.title || ''); setSourceName(d.sourceName || ''); setCookTime(d.cookTime || '')
        setPrepTime(d.prepTime || ''); setDifficulty(d.difficulty || ''); setIngredients(d.ingredients || '')
        setInstructions(d.instructions || ''); setNotes(d.notes || '')
        setManualLogCook(!!d.manualLogCook)
        setVerdict(d.verdict || null)
        if (d.scores) setScores(d.scores)
        setCookNotes(d.cookNotes || '')
        setCookedOn(d.cookedOn || '')
        setShareToFeed(d.shareToFeed !== false)
        setTagIds(Array.isArray(d.tagIds) ? d.tagIds : [])
        setRestoredDraft(true)
      }
      setDraftReady(true)
    })
    return () => { cancelled = true }
  }, [draftKey])

  const hasDraft = !!(url.trim() || recipe || title.trim() || sourceName.trim() || cookTime.trim() || prepTime.trim()
    || difficulty || ingredients.trim() || instructions.trim() || notes.trim() || cookNotes.trim() || verdict)
  // Picked photos can't be kept (iOS only lends us the file), and a local preview link won't work after a restart
  const keepableRecipe = recipe && typeof recipe.image_url === 'string' && recipe.image_url.startsWith('blob:')
    ? { ...recipe, image_url: null } : recipe
  const draft = !draftReady ? null : !hasDraft ? false : {
    open: true, mode, url, recipe: keepableRecipe, importCheck, stepsCheckDismissed,
    title, sourceName, cookTime, prepTime, difficulty, ingredients, instructions, notes,
    manualLogCook, verdict, scores, cookNotes, cookedOn, shareToFeed, tagIds,
  }
  const finishDraft = useSaveState(draftKey, draft)

  // Leaving Add without Save or Cancel (for example to Add recipes in bulk) keeps the draft
  // for next time, but marks it closed so a restart doesn't jump back into Add
  const draftRef = useRef(null)
  useEffect(() => { draftRef.current = draft })
  const draftFinishedRef = useRef(false)
  useEffect(() => () => {
    if (!draftFinishedRef.current && draftRef.current) saveState(draftKey, { ...draftRef.current, open: false })
  }, [draftKey])

  function endDraft() {
    draftFinishedRef.current = true
    finishDraft()
  }

  function startOver() {
    setMode('url'); setUrl(''); setRecipe(null); setImportCheck(null); setStepsCheckDismissed(false)
    setTitle(''); setSourceName(''); setCookTime(''); setPrepTime(''); setDifficulty('')
    setIngredients(''); setInstructions(''); setNotes('')
    setManualLogCook(startLogging); setVerdict(null)
    setScores({ flavor: 0, effort: 0, would_share: 0, true_to_recipe: 0 })
    setCookNotes(''); setCookedOn(''); setShareToFeed(true); setTagIds([])
    setCookPhotoFiles([]); setCookPhotoPreviews([])
    setPhotoPreview(null); setDuplicate(null); setError(null); setImportIssue(null)
    setRestoredDraft(false)
  }

  // On Review & Save, Back (swipe) goes back a step, same as the Back button there.
  // Cancel still leaves Add, so it switches this off first.
  const hasReview = !!recipe
  const backGuardOffRef = useRef(null)
  useEffect(() => {
    if (!hasReview) return
    const off = setBackGuard(() => { setRecipe(null); setPhotoPreview(null); return true })
    backGuardOffRef.current = off
    return off
  }, [hasReview])

  function cancelAdd() {
    backGuardOffRef.current?.()
    endDraft()
    onCancel()
  }

  // Link imports take a few seconds: rotate the progress message while they run (photo import does its own)
  const linkImporting = loading && mode === 'url' && !recipe
  useEffect(() => {
    if (!linkImporting) return
    let i = 0
    setLoadingMsg(loadingMessages[0])
    const t = setInterval(() => { i = (i + 1) % loadingMessages.length; setLoadingMsg(loadingMessages[i]) }, 2000)
    return () => { clearInterval(t); setLoadingMsg(loadingMessages[0]) }
  }, [linkImporting])

  // Share to Nom: start importing the shared link right away (after the same
  // Already in your Cookbook check a pasted link gets)
  const shareStartedRef = useRef(false)
  useEffect(() => {
    if (!fromShareRef.current || shareStartedRef.current || !url) return
    shareStartedRef.current = true
    onSharedTaken?.()
    ;(async () => {
      const existing = await findByLink(supabase, url, { userId: session.user.id, select: 'id, title' }).catch(() => [])
      if (existing.length > 0) { setDuplicate(existing[0]); return }
      importFromUrl(true)
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  // How many AI imports are left today (see claim_import in Supabase). Quietly does nothing if unavailable.
  async function refreshImportStatus() {
    const { data, error } = await supabase.rpc('import_status')
    if (error || !data) return
    setImportsLeft(data.remaining)
    setImportLimit(data.remaining === 0 && data.reset_at ? data : null)
  }

  function addManuallyInstead() {
    setMode('manual')
    if (url && !sourceName) setSourceName(friendlySiteName(url))
    setError(null)
    setImportIssue(null)
  }

  async function fetchUserTags() {
    const { data } = await supabase.from('recipes').select('tags').eq('user_id', session.user.id)
    if (!data) return
    setAvailableTags(tagChoices(data.flatMap(r => r.tags || [])))
  }

  async function checkDuplicate(urlToCheck) {
    if (!urlToCheck.trim()) return
    const existingList = await findByLink(supabase, urlToCheck, { userId: session.user.id, select: 'id, title' })
    if (existingList.length > 0) {
      setDuplicate(existingList[0])
    }
  }

  async function importFromUrl(skipDuplicateCheck = false) {
    if (!url) return
    setLoading(true)
    setError(null)
    setImportIssue(null)

    if (!skipDuplicateCheck && duplicate) {
      setLoading(false)
      return
    }

    setDuplicate(null)

    // Detect TikTok or Instagram URLs and use social import
    const isSocial = url.includes('tiktok.com') || url.includes('instagram.com')
    if (isSocial) {
      try {
        const res = await apiPost('/api/import-social', { url })
        const data = await res.json()
        if (data.limitReached) {
          setImportLimit(data.limit || {})
          setImportsLeft(0)
          setLoading(false)
          return
        }
        if (data.error) {
          setError(data.message || 'Could not import this post. Try screenshotting the caption and using From photo instead.')
          setLoading(false)
          return
        }
        setRecipe({
          title: data.title || '',
          source_url: url,
          source_name: data.source_name || (url.includes('tiktok.com') ? 'TikTok' : 'Instagram'),
          image_url: data.image_url || null,
          cook_time: data.cook_time || '',
          prep_time: data.prep_time || '',
          difficulty: data.difficulty || '',
          ingredients: data.ingredients || '',
          instructions: data.instructions || '',
          notes: '',
          tags: [],
          logCookNow: startLogging
        })
        setImportCheck({ sourceIncomplete: !!data.incomplete })
        setStepsCheckDismissed(false)
      } catch (e) {
        setError('Could not import this post. Try screenshotting the caption and using From photo instead.')
      }
      setLoading(false)
      refreshImportStatus()
      return
    }

    try {
      const result = await importRecipeFromUrl(url)
      if (result.limitReached) {
        setImportLimit(result.limit || {})
        setImportsLeft(0)
      } else if (result.site) {
        setImportIssue(result)
      } else if (result.error) {
        setError(result.error)
      } else {
        setRecipe({ ...result.recipe, notes: '', tags: [], logCookNow: startLogging })
        setImportCheck(result.check || null)
        setStepsCheckDismissed(false)
      }
    } catch {
      setError('Could not fetch recipe. Try adding it manually.')
    }
    setLoading(false)
    refreshImportStatus()
  }

  async function importFromPhoto(files) {
    if (!files || files.length === 0) return
    setLoading(true)
    setError(null)

    let msgIndex = 0
    const msgInterval = setInterval(() => {
      msgIndex = (msgIndex + 1) % loadingMessages.length
      setLoadingMsg(loadingMessages[msgIndex])
    }, 2000)

    try {
      // Convert all files to base64
      const images = await Promise.all(files.map(file => new Promise((resolve, reject) => {
        const img = new Image()
        const objectUrl = URL.createObjectURL(file)
        img.onload = () => {
          URL.revokeObjectURL(objectUrl)
          const canvas = document.createElement('canvas')
          const MAX = 1200
          const scale = Math.min(1, MAX / Math.max(img.width, img.height))
          canvas.width = Math.round(img.width * scale)
          canvas.height = Math.round(img.height * scale)
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
          const base64 = canvas.toDataURL('image/jpeg', 0.82).split(',')[1]
          resolve({ base64, mediaType: 'image/jpeg' })
        }
        img.onerror = reject
        img.src = objectUrl
      })))

      const response = await apiPost('/api/scan-recipe', { images })

      const data = await response.json()
      if (data.limitReached) {
        setImportLimit(data.limit || {})
        setImportsLeft(0)
        setPhotoPreview(null)
        throw Object.assign(new Error('import limit'), { limitReached: true })
      }
      console.log('FULL API response:', JSON.stringify(data))
      const text = data.content?.[0]?.text || ''
      const clean = text.replace(/```json|```/g, '').trim()
      const parsed = JSON.parse(clean)

      setRecipe({
        title: parsed.title || '',
        source_url: null,
        source_name: parsed.source_name || '',
        image_url: photoPreview || null,
        cook_time: parsed.cook_time || '',
        prep_time: parsed.prep_time || '',
        difficulty: parsed.difficulty || '',
        ingredients: parsed.ingredients || '',
        instructions: parsed.instructions || '',
        notes: '',
        tags: [],
        logCookNow: startLogging
      })
      setImportCheck({ sourceIncomplete: !!parsed.incomplete, fromPhoto: true })
      setStepsCheckDismissed(false)
    } catch (e) {
      console.error('Photo import error:', e)
      if (!e.limitReached) setError('Could not read the recipe from this image. Try a clearer photo or add manually.')
    }

    clearInterval(msgInterval)
    setLoadingMsg(loadingMessages[0])
    setLoading(false)
    refreshImportStatus()
  }

  function handlePhotoChange(e) {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const objectUrl = URL.createObjectURL(files[0])
    setPhotoPreview(objectUrl)
    importFromPhoto(files)
  }

  // Live, so the card goes away as soon as the missing steps are filled in
  const stepsCheckReason = recipe && importCheck && !stepsCheckDismissed
    ? missingStepsReason(recipe, importCheck)
    : null

  async function saveRecipe(recipeData) {
    if (recipeData.logCookNow && !verdict) {
      setError('Please select a verdict before saving.')
      return
    }
    setLoading(true)
    const { logCookNow, ...cleanRecipe } = recipeData
    // Share a canonical_id with everyone else who has this recipe, even if their link is a little different
    const canonicalId = await canonicalIdFor(supabase, cleanRecipe.source_url)

    const { data: saved, error: saveError } = await supabase
      .from('recipes')
      .insert({
        user_id: session.user.id,
        ...cleanRecipe,
        tags: cleanRecipe.tags || [],
        status: logCookNow ? (verdict === 'never_again' ? 'never_again' : 'cooked') : 'want_to_make',
        canonical_id: canonicalId
      })
      .select().single()

    if (saveError) { setError(saveError.message); setLoading(false); return }

    if (logCookNow && saved) {
      let cookPhotoUrls = []
      if (cookPhotoFiles.length > 0) {
        setCookPhotoUploading(true)
        try {
          cookPhotoUrls = await Promise.all(
            cookPhotoFiles.map(async f => {
              const ext = f.name.split('.').pop() || 'jpg'
              const path = `${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
              const { error } = await supabase.storage.from('cook-photos').upload(path, await shrinkImage(f), { upsert: false })
              if (error) throw error
              const { data } = supabase.storage.from('cook-photos').getPublicUrl(path)
              return data.publicUrl
            })
          )
        } catch (err) {
          setError('Cook photo upload failed. Try again.')
          setLoading(false)
          setCookPhotoUploading(false)
          return
        }
        setCookPhotoUploading(false)
      }
      const { data: newCook } = await supabase.from('cooks').insert({
        user_id: session.user.id,
        recipe_id: saved.id,
        verdict,
        flavor: scores.flavor || null,
        effort: scores.effort || null,
        would_share: scores.would_share || null,
        true_to_recipe: scores.true_to_recipe || null,
        notes: cookNotes || null,
        photo_urls: cookPhotoUrls.length > 0 ? cookPhotoUrls : null,
        cooked_at: cookedAtFor(cookedOn),
        ...(shareToFeed ? {} : { shared_to_feed: false }),
      }).select('id').single()
      if (newCook && tagIds.length > 0) {
        await saveCookTags({ cookId: newCook.id, recipeId: saved.id, actorId: session.user.id, nextIds: tagIds })
      }
      success()
      maybeAskForRating(session.user.id, verdict)
      endDraft()
      onSave(saved, true)
    } else {
      success()
      endDraft()
      onSave()
    }
    setLoading(false)
  }

  function handleManualSave() {
    if (!title) { setError('Title is required.'); return }
    saveRecipe({
      title,
      source_url: null,
      source_name: sourceName,
      image_url: null,
      cook_time: cookTime,
      prep_time: prepTime,
      difficulty,
      ingredients,
      instructions,
      notes,
      logCookNow: manualLogCook
    })
  }

  const inputStyle = {
    width: '100%', padding: '10px 14px',
    border: '1.5px solid var(--tan)', borderRadius: 'var(--radius-md)',
    background: 'var(--cream)', fontFamily: 'var(--font-body)',
    fontSize: '14px', color: 'var(--ink)', outline: 'none', boxSizing: 'border-box'
  }

  const labelStyle = {
    display: 'block', fontSize: '12px', fontWeight: '600',
    color: 'var(--charcoal)', marginBottom: '6px', letterSpacing: '0.04em'
  }

  const verdictAndScoresUI = (logCookFlag) => logCookFlag && (
    <div style={{ background: 'var(--warm-white)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--parchment)', padding: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: '4px' }}>Your cook photo</div>
        <div style={{ fontSize: '11px', color: 'var(--muted)', marginBottom: '12px' }}>A photo of how yours turned out (separate from the recipe photo above).</div>
        <input ref={cookPhotoInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }}
          onChange={e => {
            const files = Array.from(e.target.files || [])
            if (files.length === 0) return
            setCookPhotoFiles(prev => [...prev, ...files])
            setCookPhotoPreviews(prev => [...prev, ...files.map(f => URL.createObjectURL(f))])
          }}
        />
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {cookPhotoPreviews.map((src, i) => (
            <div key={i} style={{ position: 'relative', width: '80px', height: '80px', borderRadius: 'var(--radius-md)', overflow: 'hidden', flexShrink: 0 }}>
              <img loading="lazy" decoding="async" src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              <button className="nom-hit" aria-label="Remove photo" onClick={() => {
                setCookPhotoFiles(prev => prev.filter((_, j) => j !== i))
                setCookPhotoPreviews(prev => prev.filter((_, j) => j !== i))
              }} style={{ position: 'absolute', top: '4px', right: '4px', width: '20px', height: '20px', borderRadius: '50%', background: 'rgba(0,0,0,0.55)', border: 'none', color: 'white', fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}><IconX size={10} strokeWidth={2.2} /></button>
            </div>
          ))}
          <button aria-label="Add photo" onClick={() => cookPhotoInputRef.current?.click()} style={{ width: '80px', height: '80px', borderRadius: 'var(--radius-md)', border: '1.5px dashed var(--tan)', background: 'var(--parchment)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 5v14M5 12h14" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round"/></svg>
          </button>
        </div>
      </div>
      <div>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: '12px' }}>The verdict</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {verdictOptions.map(v => (
            <button key={v.value} onClick={() => { tap(); setVerdict(v.value) }} style={{
              padding: '12px 16px', borderRadius: 'var(--radius-md)',
              border: `2px solid ${verdict === v.value ? v.border : 'var(--parchment)'}`,
              background: verdict === v.value ? v.bg : 'var(--cream)',
              cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s'
            }}>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '14px', fontWeight: '500', color: verdict === v.value ? v.color : 'var(--ink)' }}>{v.label}</div>
              <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>{v.sub}</div>
            </button>
          ))}
        </div>
      </div>
      <div>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: '12px' }}>Nuance scores</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {nuanceCategories.map(cat => (
            // Label on its own line: inside this card there isn't room for the label, 5 dots and the score side by side on a phone
            <div key={cat.key}>
            <div style={{ fontSize: '13px', fontWeight: '500', color: 'var(--charcoal)', marginBottom: '6px' }}>{cat.label}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '8px', flex: 1 }}>
                {[1,2,3,4,5].map(n => (
                  <button key={n} onClick={() => { tap(); setScores(s => ({...s, [cat.key]: n})) }} style={{
                    width: '32px', height: '32px', borderRadius: '50%', padding: 0, flexShrink: 0,
                    border: `2px solid ${scores[cat.key] >= n ? 'var(--clay)' : 'var(--tan)'}`,
                    background: scores[cat.key] >= n ? 'var(--clay)' : 'transparent',
                    color: scores[cat.key] >= n ? 'var(--cream)' : 'var(--muted)',
                    fontFamily: 'var(--font-display)', fontSize: '11px', fontWeight: '600',
                    cursor: 'pointer', transition: 'all 0.15s'
                  }}>{n}</button>
                ))}
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: '700', color: 'var(--clay)', width: '36px', flexShrink: 0, whiteSpace: 'nowrap', textAlign: 'right' }}>
                {scores[cat.key] > 0 ? `${scores[cat.key]}/5` : '–'}
              </span>
            </div>
            </div>
          ))}
        </div>
      </div>
      <CookDateField value={cookedOn} onChange={setCookedOn} />
      <div>
        <label style={labelStyle}>Cook notes</label>
        <textarea value={cookNotes} onChange={e => setCookNotes(e.target.value)}
          placeholder="What did you tweak? Would you change anything?" rows={3}
          style={{ ...inputStyle, resize: 'vertical' }} />
      </div>
      <TagPicker myId={session.user.id} value={tagIds} onChange={setTagIds} />
      <ShareToFeedToggle value={shareToFeed} onChange={setShareToFeed} />
    </div>
  )

  const reviewScreen = (
    <div style={{ background: 'var(--warm-white)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--parchment)', padding: '28px' }}>
      <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: '20px' }}>Review & Save</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div>
          <label style={labelStyle}>Title</label>
          <input value={recipe?.title || ''} onChange={e => setRecipe({...recipe, title: e.target.value})} style={inputStyle} />
        </div>
        <div>
          <label style={labelStyle}>Source</label>
          <input value={recipe?.source_name || ''} onChange={e => setRecipe({...recipe, source_name: e.target.value})} style={inputStyle} />
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Prep time</label>
            <input value={recipe?.prep_time || ''} onChange={e => setRecipe({...recipe, prep_time: e.target.value})} placeholder="e.g. 15 min" style={inputStyle} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Total time</label>
            <input value={recipe?.cook_time || ''} onChange={e => setRecipe({...recipe, cook_time: e.target.value})} placeholder="e.g. 45 min" style={inputStyle} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Difficulty</label>
            <select value={recipe?.difficulty || ''} onChange={e => setRecipe({...recipe, difficulty: e.target.value})} style={inputStyle}>
              <option value="">Select</option>
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
            </select>
          </div>
        </div>
                <div>
          <label style={labelStyle}>Image (optional) <span style={{ fontWeight: '400', color: 'var(--muted)', fontSize: '11px' }}>This is the recipe's photo. For a photo of your own cook, use "Already made this?" below.</span></label>
          <input
            ref={reviewPhotoInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={async e => {
              const file = e.target.files?.[0]
              if (!file) return
              setReviewPhotoUploading(true)
              const ext = file.name.split('.').pop() || 'jpg'
              const path = `${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
              const { error } = await supabase.storage.from('recipe-images').upload(path, await shrinkImage(file), { upsert: false })
              if (!error) {
                const { data } = supabase.storage.from('recipe-images').getPublicUrl(path)
                setRecipe({ ...recipe, image_url: data.publicUrl })
              }
              setReviewPhotoUploading(false)
              e.target.value = ''
            }}
          />
          {recipe?.image_url ? (
            <div style={{ position: 'relative', height: '140px', borderRadius: 'var(--radius-md)', overflow: 'hidden', marginBottom: '8px' }}>
              <img loading="lazy" decoding="async"
                key={recipe.image_url}
                src={recipe.image_url}
                alt=""
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                onError={async e => {
                  e.target.onerror = null // prevent loop
                  const failedUrl = recipe.image_url
                  // Only touch the image if the user hasn't removed or replaced it in the meantime
                  const replaceIfUnchanged = next => setRecipe(r => (r.image_url === failedUrl ? { ...r, image_url: next } : r))
                  try {
                    const ogRes = await apiPost('/api/fetch-og-image', { url: recipe.source_url })
                    const ogData = await ogRes.json()
                    const isGenericFallback = ogData.image_url && (
                      ogData.image_url.includes('defaultOg') ||
                      ogData.image_url.includes('default-og') ||
                      ogData.image_url.includes('placeholder')
                    )
                    if (ogData.image_url && !isGenericFallback && ogData.image_url !== failedUrl) {
                      replaceIfUnchanged(ogData.image_url)
                    } else {
                      replaceIfUnchanged('')
                    }
                  } catch {
                    replaceIfUnchanged('')
                  }
                }}
              />
              <button onClick={() => setRecipe(r => ({ ...r, image_url: '' }))} aria-label="Remove image" style={{ position: 'absolute', top: '8px', right: '8px', width: '28px', height: '28px', borderRadius: '50%', background: 'rgba(0,0,0,0.5)', border: 'none', color: 'white', fontSize: '14px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><IconX size={11} strokeWidth={2.2} /></button>
              <button className="nom-hit" aria-label="Change photo" onClick={() => reviewPhotoInputRef.current?.click()} style={{ position: 'absolute', top: '8px', right: '44px', width: '28px', height: '28px', borderRadius: '50%', background: 'rgba(0,0,0,0.5)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </button>
            </div>
          ) : (
            <button onClick={() => reviewPhotoInputRef.current?.click()} disabled={reviewPhotoUploading} style={{ width: '100%', padding: '14px', border: '1.5px dashed var(--tan)', borderRadius: 'var(--radius-md)', background: 'var(--parchment)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginBottom: '8px' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z" stroke="var(--muted)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/><circle cx="12" cy="13" r="4" stroke="var(--muted)" strokeWidth="1.8"/></svg>
              <span style={{ fontSize: '13px', fontWeight: '600', color: 'var(--muted)' }}>{reviewPhotoUploading ? 'Uploading...' : 'Upload photo'}</span>
            </button>
          )}
          <input value={recipe?.image_url || ''} onChange={e => setRecipe({...recipe, image_url: e.target.value})} placeholder="Or paste a URL: https://..." style={inputStyle} />
        </div>

        {/* Tags */}
        <div>
          <label style={labelStyle}>Tags</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            {availableTags.map(tag => {
              const selected = hasTag(recipe?.tags, tag)
              return (
                <button key={tag} onClick={() => {
                  const current = recipe?.tags || []
                  setRecipe({ ...recipe, tags: selected ? current.filter(t => tagKey(t) !== tagKey(tag)) : [...current, tag] })
                }} style={{
                  padding: '5px 12px', border: '1.5px solid',
                  borderColor: selected ? 'var(--clay)' : 'var(--tan)',
                  borderRadius: 'var(--radius-pill)',
                  background: selected ? 'var(--clay)' : 'transparent',
                  color: selected ? 'var(--cream)' : 'var(--muted)',
                  fontFamily: 'var(--font-body)', fontSize: '12px', fontWeight: '600',
                  cursor: 'pointer', transition: 'all 0.15s'
                }}>{tag}</button>
              )
            })}
          </div>
          <input placeholder="+ Add custom tag" style={{ ...inputStyle, fontSize: '13px' }}
            onKeyDown={e => {
              if (e.key === 'Enter' && e.target.value.trim()) {
                setRecipe({ ...recipe, tags: addTag(recipe?.tags, e.target.value, availableTags) })
                e.target.value = ''
              }
            }}
          />
          {(recipe?.tags || []).filter(t => !hasTag(availableTags, t)).map(tag => (
            <div key={tag} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', marginTop: '6px', marginRight: '6px', padding: '4px 10px', background: 'var(--parchment)', borderRadius: 'var(--radius-pill)', fontSize: '12px', color: 'var(--charcoal)' }}>
              {tag}
              <button className="nom-hit" aria-label="Remove tag" onClick={() => setRecipe({ ...recipe, tags: (recipe?.tags || []).filter(t => t !== tag) })} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: '14px', lineHeight: 1, padding: 0 }}><IconX size={11} strokeWidth={2.2} /></button>
            </div>
          ))}
        </div>

        <div>
          <label style={labelStyle}>
            Ingredients
            {recipe?.ingredients ? <span style={{ marginLeft: '8px', fontSize: '10px', color: 'var(--forest)', fontWeight: '700', letterSpacing: '0.06em', display: 'inline-flex', alignItems: 'center', gap: '3px' }}><IconCheck size={11} strokeWidth={3} />IMPORTED</span> : <span style={{ marginLeft: '8px', fontSize: '10px', color: 'var(--muted)', fontWeight: '500' }}>not found, add it below</span>}
          </label>
          <SectionTextarea value={recipe?.ingredients || ''} onChange={v => setRecipe(r => ({ ...r, ingredients: v }))} placeholder="One ingredient per line..." rows={5} style={{ ...inputStyle, resize: 'vertical' }} />
        </div>
        {stepsCheckReason && (
          <div style={{ background: 'var(--cream)', border: '1px solid var(--ember)', borderRadius: 'var(--radius-md)', padding: '14px 16px' }}>
            <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--ink)', marginBottom: '4px' }}>
              {stepsCheckReason === 'no_steps' ? "We couldn't find the steps" : 'This recipe might be missing some steps'}
            </div>
            <div style={{ fontSize: '13px', color: 'var(--charcoal)', marginBottom: '12px', lineHeight: 1.45 }}>
              {importCheck?.fromPhoto
                ? 'If the recipe runs onto another page, go back and add a photo of it too, or type the missing steps below.'
                : 'Check the original and add anything missing below.'}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
              {recipe?.source_url && (
                <button onClick={() => openLink(recipe.source_url)} style={{
                  padding: '9px 16px', minHeight: '44px', background: 'var(--clay)', color: 'var(--cream)',
                  border: 'none', borderRadius: 'var(--radius-pill)',
                  fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
                }}>Open the original</button>
              )}
              <button onClick={() => setStepsCheckDismissed(true)} style={{
                padding: '9px 4px', minHeight: '44px', background: 'none', border: 'none', color: 'var(--muted)',
                fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
              }}>Looks right</button>
            </div>
          </div>
        )}
        <div>
          <label style={labelStyle}>
            Instructions
            {recipe?.instructions ? <span style={{ marginLeft: '8px', fontSize: '10px', color: 'var(--forest)', fontWeight: '700', letterSpacing: '0.06em', display: 'inline-flex', alignItems: 'center', gap: '3px' }}><IconCheck size={11} strokeWidth={3} />IMPORTED</span> : <span style={{ marginLeft: '8px', fontSize: '10px', color: 'var(--muted)', fontWeight: '500' }}>not found, add it below</span>}
          </label>
          <SectionTextarea value={recipe?.instructions || ''} onChange={v => setRecipe(r => ({ ...r, instructions: v }))} placeholder="Steps..." rows={5} style={{ ...inputStyle, resize: 'vertical' }} />
        </div>
        <div>
          <label style={labelStyle}>Recipe notes (optional)</label>
          <div style={{ fontSize: '11px', color: 'var(--muted)', marginBottom: '6px', marginTop: '-4px' }}>Private notes. Only you can see these.</div>
          <textarea value={recipe?.notes || ''} onChange={e => setRecipe({...recipe, notes: e.target.value})} placeholder="Tweaks, substitutions, context..." rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
        </div>

        {/* Log a Cook toggle */}
        <div style={{ background: 'var(--parchment)', borderRadius: 'var(--radius-md)', padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--ink)', marginBottom: '2px' }}>Already made this?</div>
            <div style={{ fontSize: '12px', color: 'var(--muted)' }}>Log a Cook right away</div>
          </div>
          <button onClick={() => { setRecipe({ ...recipe, logCookNow: !recipe?.logCookNow }); setVerdict(null); setScores({ flavor: 0, effort: 0, would_share: 0, true_to_recipe: 0 }); setCookNotes(''); setCookPhotoFiles([]); setCookPhotoPreviews([]) }} style={{
            width: '44px', height: '26px', borderRadius: '13px', border: 'none',
            background: recipe?.logCookNow ? 'var(--clay)' : 'var(--tan)',
            cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0
          }}>
            <div style={{ position: 'absolute', top: '3px', left: recipe?.logCookNow ? '21px' : '3px', width: '20px', height: '20px', borderRadius: '50%', background: 'white', transition: 'left 0.2s' }} />
          </button>
        </div>

        {verdictAndScoresUI(recipe?.logCookNow)}
      </div>

      {error && <div style={{ background: '#FDE8E8', border: '1px solid #F5C0C0', borderRadius: 'var(--radius-md)', padding: '10px 14px', fontSize: '13px', color: '#B85252', margin: '16px 0' }}>{error}</div>}

      <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
        <button onClick={() => { setRecipe(null); setPhotoPreview(null) }} style={{
          padding: '13px 20px', background: 'transparent', color: 'var(--muted)',
          border: '1.5px solid var(--tan)', borderRadius: 'var(--radius-pill)',
          fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
        }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><IconChevronLeft size={15} />Back</span></button>
        <button onClick={() => saveRecipe(recipe)} disabled={loading} style={{
          flex: 1, padding: '13px',
          background: loading ? 'var(--tan)' : 'var(--clay)',
          color: 'var(--cream)', border: 'none', borderRadius: 'var(--radius-pill)',
          fontFamily: 'var(--font-body)', fontSize: '14px', fontWeight: '600',
          cursor: loading ? 'not-allowed' : 'pointer'
        }}>{loading ? 'Saving...' : recipe?.logCookNow ? 'Save & Log Cook' : 'Save to My Cookbook'}</button>
      </div>
    </div>
  )

  const importLimitCard = importLimit && (() => {
    const copy = importLimitCopy(importLimit)
    return (
      <div style={{ background: 'var(--cream)', border: '1px solid var(--ember)', borderRadius: 'var(--radius-md)', padding: '14px 16px', marginBottom: '16px' }}>
        <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--ink)', marginBottom: '4px' }}>{copy.title}</div>
        <div style={{ fontSize: '13px', color: 'var(--charcoal)', marginBottom: '12px', lineHeight: 1.45 }}>{copy.body}</div>
        <button onClick={addManuallyInstead} style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px',
          padding: '9px 16px', background: 'var(--clay)', color: 'var(--cream)',
          border: 'none', borderRadius: 'var(--radius-pill)',
          fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
        }}>Add manually</button>
      </div>
    )
  })()

  const importsLeftNote = !importLimit && importsLeft > 0 && importsLeft <= 2 && (
    <div style={{ fontSize: '12px', color: 'var(--muted)', textAlign: 'center', marginTop: '10px' }}>
      {importsLeft === 1 ? '1 import left today' : `${importsLeft} imports left today`}
    </div>
  )

  // A moment while the saved draft loads, so the empty form doesn't flash first
  if (!draftReady) return <div style={{ minHeight: '100vh', background: 'var(--cream)' }} />

  return (
    <div style={{ minHeight: '100vh', background: 'var(--cream)', padding: '24px', paddingTop: 'calc(24px + var(--safe-top))', paddingBottom: 'calc(60px + var(--safe-bottom))' }}>
      {/* Solid strip behind the iPhone status bar so content doesn't scroll under the clock */}
      <div style={{ position: 'fixed', top: 0, left: 0, right: 0, height: 'var(--safe-top)', background: 'var(--cream)', zIndex: 150 }} />
      <div style={{ maxWidth: '480px', margin: '0 auto' }}>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: restoredDraft && hasDraft ? '12px' : '32px' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: '500', color: 'var(--ink)' }}>Add recipe</div>
          <button onClick={cancelAdd} style={{
            padding: '8px 16px', background: 'transparent', color: 'var(--muted)',
            border: '1.5px solid var(--tan)', borderRadius: 'var(--radius-pill)',
            fontFamily: 'var(--font-body)', fontSize: '12px', fontWeight: '600', cursor: 'pointer'
          }}>Cancel</button>
        </div>

        {restoredDraft && hasDraft && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '20px', fontSize: '13px', color: 'var(--muted)' }}>
            <span>Picked up where you left off.</span>
            <button className="nom-hit" onClick={() => { tap(); startOver() }} style={{ background: 'none', border: 'none', padding: 0, fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', color: 'var(--clay)', cursor: 'pointer' }}>Start over</button>
          </div>
        )}

        {!recipe && (
          <div style={{ display: 'flex', background: 'var(--parchment)', borderRadius: 'var(--radius-pill)', padding: '4px', marginBottom: '28px' }}>
            {['url', 'photo', 'manual'].map(m => (
              <button key={m} onClick={() => { setMode(m); setError(null); setImportIssue(null); setDuplicate(null); setPhotoPreview(null) }} style={{
                flex: 1, padding: '8px', border: 'none', borderRadius: 'var(--radius-pill)',
                background: mode === m ? 'var(--clay)' : 'transparent',
                color: mode === m ? 'var(--cream)' : 'var(--muted)',
                fontFamily: 'var(--font-body)', fontSize: '12px', fontWeight: '600',
                cursor: 'pointer', transition: 'all 0.15s'
              }}>
                {m === 'url' ? 'From link' : m === 'photo' ? 'From photo' : 'Manual'}
              </button>
            ))}
          </div>
        )}

        {/* URL Import */}
        {mode === 'url' && !recipe && (
          <div style={{ background: 'var(--warm-white)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--parchment)', padding: '28px' }}>
            <label style={labelStyle}>Recipe URL</label>
            <input type="url" value={url}
              onChange={e => { setUrl(e.target.value); setDuplicate(null); setImportIssue(null) }}
              onBlur={e => checkDuplicate(e.target.value)}
              placeholder="https://www.seriouseats.com or TikTok/Instagram link..." style={{ ...inputStyle, marginBottom: '16px' }} />

            {duplicate && (
              <div style={{ background: '#FBF0E6', border: '1px solid #E8A87C', borderRadius: 'var(--radius-md)', padding: '12px 14px', marginBottom: '16px' }}>
                <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--clay)', marginBottom: '4px' }}>Already in your Cookbook</div>
                <div style={{ fontSize: '12px', color: 'var(--charcoal)', marginBottom: '10px' }}>"{duplicate.title}" is already saved.</div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={cancelAdd} style={{ flex: 1, padding: '8px', background: 'var(--clay)', color: 'var(--cream)', border: 'none', borderRadius: 'var(--radius-pill)', fontFamily: 'var(--font-body)', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>Go to Cookbook</button>
                  <button onClick={() => { setDuplicate(null); importFromUrl(true) }} style={{ flex: 1, padding: '8px', background: 'transparent', color: 'var(--muted)', border: '1.5px solid var(--tan)', borderRadius: 'var(--radius-pill)', fontFamily: 'var(--font-body)', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>Add anyway</button>
                </div>
              </div>
            )}

            {error && <div style={{ background: '#FDE8E8', border: '1px solid #F5C0C0', borderRadius: 'var(--radius-md)', padding: '10px 14px', fontSize: '13px', color: '#B85252', marginBottom: '16px' }}>{error}</div>}

            {importLimitCard}

            {importIssue && !importLimit && (
              <div style={{ background: 'var(--cream)', border: '1px solid var(--ember)', borderRadius: 'var(--radius-md)', padding: '14px 16px', marginBottom: '16px' }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--ink)', marginBottom: '4px' }}>
                  {importIssue.blocked
                    ? `${importIssue.site} doesn't let apps read their recipes yet.`
                    : `We couldn't find a recipe on this page.`}
                </div>
                <div style={{ fontSize: '13px', color: 'var(--charcoal)', marginBottom: '12px', lineHeight: 1.45 }}>
                  No worries! Snap a screenshot of the recipe and we'll pull it in from the photo.
                </div>
                <button onClick={() => { setMode('photo'); setImportIssue(null); setError(null) }} style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '9px 16px', background: 'var(--clay)', color: 'var(--cream)',
                  border: 'none', borderRadius: 'var(--radius-pill)',
                  fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
                }}><IconCamera size={15} /> Add from photo</button>
              </div>
            )}

            {!duplicate && !importLimit && (
              <button onClick={async () => {
                const existingList = await findByLink(supabase, url, { userId: session.user.id, select: 'id, title' })
                if (existingList.length > 0) {
                  setDuplicate(existingList[0])
                  return
                }
                importFromUrl(true)
              }} disabled={loading || !url} style={{
                width: '100%', padding: '13px',
                background: loading || !url ? 'var(--tan)' : 'var(--clay)',
                color: 'var(--cream)', border: 'none', borderRadius: 'var(--radius-pill)',
                fontFamily: 'var(--font-body)', fontSize: '14px', fontWeight: '600',
                cursor: loading || !url ? 'not-allowed' : 'pointer'
              }}>{loading ? 'Importing...' : 'Import recipe'}</button>
            )}
            {linkImporting && (
              <div style={{ textAlign: 'center', padding: '28px 12px 8px' }}>
                <div style={{ width: '36px', height: '36px', border: '3px solid var(--parchment)', borderTop: '3px solid var(--clay)', borderRadius: '50%', margin: '0 auto 16px', animation: 'spin 1s linear infinite' }} />
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '16px', fontWeight: '600', color: 'var(--ink)', marginBottom: '4px' }}>{loadingMsg}</div>
                <div style={{ fontSize: '12px', color: 'var(--muted)' }}>This takes about 10 to 15 seconds</div>
              </div>
            )}
            {!duplicate && !linkImporting && importsLeftNote}
          </div>
        )}

        {/* Photo Import */}
        {mode === 'photo' && !recipe && (
          <div style={{ background: 'var(--warm-white)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--parchment)', padding: '28px' }}>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotoChange}
              style={{ display: 'none' }}
            />

            {importLimitCard}

            {!loading && !photoPreview && !importLimit && (
              <div
                onClick={() => photoInputRef.current?.click()}
                style={{
                  border: '2px dashed var(--tan)', borderRadius: 'var(--radius-lg)',
                  padding: '48px 24px', textAlign: 'center', cursor: 'pointer',
                  transition: 'border-color 0.15s'
                }}
              >
                <div style={{ color: 'var(--clay)', marginBottom: '12px', display: 'flex', justifyContent: 'center' }}><IconCamera size={32} strokeWidth={1.6} /></div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '16px', fontWeight: '600', color: 'var(--ink)', marginBottom: '6px' }}>
                  Upload a photo of your recipe
                </div>
                <div style={{ fontSize: '13px', color: 'var(--muted)', lineHeight: '1.5' }}>
                  Works with screenshots, cookbook pages, or handwritten cards. Select multiple photos if your recipe spans more than one page.
                </div>
                <div style={{ marginTop: '20px', padding: '12px 24px', background: 'var(--clay)', color: 'var(--cream)', borderRadius: 'var(--radius-pill)', display: 'inline-block', fontSize: '13px', fontWeight: '600' }}>
                  Choose Photo(s)
                </div>
              </div>
            )}
            {!loading && !photoPreview && importsLeftNote}

            {loading && (
              <div style={{ textAlign: 'center', padding: '48px 24px' }}>
                {photoPreview && (
                  <div style={{ height: '140px', borderRadius: 'var(--radius-md)', overflow: 'hidden', marginBottom: '24px', opacity: 0.6 }}>
                    <img loading="lazy" decoding="async" src={photoPreview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>
                )}
                <div style={{ width: '36px', height: '36px', border: '3px solid var(--parchment)', borderTop: '3px solid var(--clay)', borderRadius: '50%', margin: '0 auto 16px', animation: 'spin 1s linear infinite' }} />
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '16px', fontWeight: '600', color: 'var(--ink)', marginBottom: '4px' }}>{loadingMsg}</div>
                <div style={{ fontSize: '12px', color: 'var(--muted)' }}>This takes about 10 to 15 seconds</div>
              </div>
            )}

            {error && <div style={{ background: '#FDE8E8', border: '1px solid #F5C0C0', borderRadius: 'var(--radius-md)', padding: '10px 14px', fontSize: '13px', color: '#B85252', marginTop: '16px' }}>{error}</div>}
          </div>
        )}

        {/* Review screen — shared by all import modes */}
        {recipe && reviewScreen}

        {/* Manual entry */}
        {mode === 'manual' && !recipe && (
          <div style={{ background: 'var(--warm-white)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--parchment)', padding: '28px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={labelStyle}>Title *</label>
                <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Recipe name" style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Source</label>
                <input value={sourceName} onChange={e => setSourceName(e.target.value)} placeholder="e.g. Grandma's recipe, NYT Cooking" style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Image URL (optional) <span style={{ fontWeight: '400', color: 'var(--muted)', fontSize: '11px' }}>This is the recipe's photo. For a photo of your own cook, use "Already made this?" below.</span></label>
                <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://..." style={inputStyle} />
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle}>Prep time</label>
                  <input value={prepTime} onChange={e => setPrepTime(e.target.value)} placeholder="e.g. 15 min" style={inputStyle} />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle}>Total time</label>
                  <input value={cookTime} onChange={e => setCookTime(e.target.value)} placeholder="e.g. 45 min" style={inputStyle} />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle}>Difficulty</label>
                  <select value={difficulty} onChange={e => setDifficulty(e.target.value)} style={inputStyle}>
                    <option value="">Select</option>
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>
              </div>
              <div>
                <label style={labelStyle}>Ingredients</label>
                <SectionTextarea value={ingredients} onChange={setIngredients} placeholder="One ingredient per line..." rows={4} style={{ ...inputStyle, resize: 'vertical' }} />
              </div>
              <div>
                <label style={labelStyle}>Instructions</label>
                <SectionTextarea value={instructions} onChange={setInstructions} placeholder="Steps..." rows={4} style={{ ...inputStyle, resize: 'vertical' }} />
              </div>
              <div>
                <label style={labelStyle}>Recipe notes (optional)</label>
                <div style={{ fontSize: '11px', color: 'var(--muted)', marginBottom: '6px', marginTop: '-4px' }}>Private notes. Only you can see these.</div>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Tweaks, substitutions, context..." rows={2} style={{ ...inputStyle, resize: 'vertical' }} />
              </div>
            </div>

            <div style={{ marginTop: '14px', background: 'var(--parchment)', borderRadius: 'var(--radius-md)', padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--ink)', marginBottom: '2px' }}>Already made this?</div>
                <div style={{ fontSize: '12px', color: 'var(--muted)' }}>Log a Cook right away</div>
              </div>
              <button onClick={() => { setManualLogCook(v => !v); setVerdict(null); setScores({ flavor: 0, effort: 0, would_share: 0, true_to_recipe: 0 }); setCookNotes(''); setCookPhotoFiles([]); setCookPhotoPreviews([]) }} style={{
                width: '44px', height: '26px', borderRadius: '13px', border: 'none',
                background: manualLogCook ? 'var(--clay)' : 'var(--tan)',
                cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0
              }}>
                <div style={{ position: 'absolute', top: '3px', left: manualLogCook ? '21px' : '3px', width: '20px', height: '20px', borderRadius: '50%', background: 'white', transition: 'left 0.2s' }} />
              </button>
            </div>

            {verdictAndScoresUI(manualLogCook)}

            {error && <div style={{ background: '#FDE8E8', border: '1px solid #F5C0C0', borderRadius: 'var(--radius-md)', padding: '10px 14px', fontSize: '13px', color: '#B85252', margin: '16px 0' }}>{error}</div>}

            <button onClick={handleManualSave} disabled={loading} style={{
              width: '100%', padding: '13px',
              background: loading ? 'var(--tan)' : 'var(--clay)',
              color: 'var(--cream)', border: 'none', borderRadius: 'var(--radius-pill)',
              fontFamily: 'var(--font-body)', fontSize: '14px', fontWeight: '600',
              cursor: loading ? 'not-allowed' : 'pointer', marginTop: '8px'
            }}>{loading ? 'Saving...' : 'Save to My Cookbook'}</button>
          </div>
        )}

        {/* Bulk import lives one tap away from the single-recipe tabs */}
        {!recipe && !loading && !startLogging && onOpenImport && (
          <button onClick={onOpenImport} style={{
            width: '100%', marginTop: '20px', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px',
            background: 'transparent', border: '1.5px dashed var(--tan)', borderRadius: 'var(--radius-md)',
            textAlign: 'left', cursor: 'pointer', fontFamily: 'var(--font-body)'
          }}>
            <span style={{ flex: 1 }}>
              <span style={{ display: 'block', fontSize: '14px', fontWeight: '700', color: 'var(--ink)' }}>Add recipes in bulk</span>
              <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)', marginTop: '2px', lineHeight: 1.45 }}>Have a ton of saved recipes you're ready to bring into Nom? Bring them over in bulk from Paprika or a list of links.</span>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
        )}

      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  )
}// cache bust
