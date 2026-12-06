;(() => {
  "use strict"
  const profileKey = "e61.audio.spotify.profile.v1"
  const cooldownKey = "e61.audio.spotify.retry.v1"
  const redirectUri = new URL("./", location.href).href
  const scopes = "user-read-playback-state user-modify-playback-state"
  const playerUrl = "https://api.spotify.com/v1/me/player"
  const clientPattern = /^[a-f0-9]{32}$/i
  const pendingLifetime = 10 * 60 * 1000
  let refreshing = null
  let retryAt = 0
  let temporaryReturn = null

  function failure(code, message, metadata = {}) {
    return Object.assign(new Error(message), { code }, metadata)
  }

  function readProfile() {
    try {
      return JSON.parse(localStorage.getItem(profileKey)) || {}
    } catch {
      return {}
    }
  }

  function save(profile) {
    try {
      localStorage.setItem(profileKey, JSON.stringify(profile))
    } catch {
      throw failure("storage", "Spotify-yhteys tarvitsee selaimen paikallisen tallennustilan.")
    }
  }

  function getStatus() {
    const profile = readProfile()
    const hasPending = Boolean(profile.pending && Date.now() - profile.pending.started < pendingLifetime)
    return {
      clientId: profile.clientId || "",
      connected: Boolean(profile.token?.refresh),
      hasPending,
      redirectUri,
      retryAt: cooldown(),
    }
  }

  function cooldown() {
    let stored = 0
    try {
      stored = Number(localStorage.getItem(cooldownKey)) || 0
    } catch {}
    return Math.max(stored, retryAt)
  }

  function checkCooldown() {
    const until = cooldown()
    if (until > Date.now()) {
      const seconds = Math.ceil((until - Date.now()) / 1000)
      throw failure("rate_limited", "Spotify pyytää odottamaan " + seconds + " sekuntia.", { retryAt: until })
    }
  }

  function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes))
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
  }

  async function connect(input) {
    const clientId = String(input || "").trim()
    if (!clientPattern.test(clientId)) {
      throw failure("client_id", "Anna Spotify Developer Dashboardin 32-merkkinen Client ID.")
    }
    if (!globalThis.crypto?.subtle) throw failure("secure_context", "Avaa Äänipöydän HTTPS-osoite Safarissa.")
    checkCooldown()
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(64)))
    const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
    temporaryReturn = null
    save({ clientId, login: state, pending: { verifier, started: Date.now() } })
    const authorize = new URL("https://accounts.spotify.com/authorize")
    authorize.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes,
      state,
      code_challenge_method: "S256",
      code_challenge: base64url(new Uint8Array(digest)),
    })
    location.assign(authorize.href)
  }

  function disconnect() {
    temporaryReturn = null
    save({ clientId: readProfile().clientId || "" })
  }

  async function request(url, options) {
    checkCooldown()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    let response
    try {
      response = await fetch(url, {
        ...options,
        signal: controller.signal,
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
      })
    } catch {
      throw failure("network", "Yhteys Spotifyhin katkesi. Tarkista verkkoyhteys ja yritä uudelleen.")
    } finally {
      clearTimeout(timer)
    }
    if (response.status === 429) {
      const delay = response.headers.get("Retry-After") || ""
      const until = /^\d+$/.test(delay) ? Date.now() + Number(delay) * 1000 : Date.parse(delay)
      retryAt = Math.max(cooldown(), Date.now() + 1000, until || Date.now() + 30000)
      try {
        localStorage.setItem(cooldownKey, String(retryAt))
      } catch {}
      checkCooldown()
    }
    return response
  }

  function signInAgain() {
    return failure("sign_in", "Spotify-kirjautuminen on vanhentunut. Yhdistä Spotify uudelleen.")
  }

  async function exchange(profile, grant) {
    const response = await request("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...grant, client_id: profile.clientId }),
    })
    const payload = await response.json().catch(() => ({}))
    const latest = readProfile()
    if (latest.login !== profile.login) throw signInAgain()
    // Another tab can rotate the same session token while this request is in flight.
    if (latest.token && latest.token.access !== profile.token?.access) return latest.token
    if (!response.ok) {
      if (payload.error === "invalid_grant") {
        disconnect()
        throw signInAgain()
      }
      if (payload.error === "invalid_client")
        throw failure("client_id", "Tarkista Client ID ja Spotifyn asetusten Redirect URI.")
      throw failure(
        "authorization",
        "Spotify ei vahvistanut kirjautumista. Tarkista sovelluksen asetukset ja yhdistä uudelleen.",
      )
    }
    const refresh = payload.refresh_token || profile.token?.refresh
    const lifetime = Number(payload.expires_in)
    if (
      !payload.access_token ||
      !refresh ||
      !(lifetime > 0) ||
      payload.token_type?.toLowerCase() !== "bearer"
    ) {
      throw failure(
        "authorization",
        "Spotify palautti puutteellisen kirjautumisvastauksen. Yhdistä uudelleen.",
      )
    }
    if (
      typeof payload.scope === "string" &&
      !scopes.split(" ").every((scope) => payload.scope.split(" ").includes(scope))
    ) {
      disconnect()
      throw failure("scope", "Salli Spotifylle toiston lukeminen ja ohjaaminen yhdistämällä uudelleen.")
    }
    const token = { access: payload.access_token, refresh, expiresAt: Date.now() + lifetime * 1000 }
    save({ clientId: profile.clientId, login: profile.login, token })
    return token
  }

  function getReturnLink() {
    if (temporaryReturn && temporaryReturn.until <= Date.now()) temporaryReturn = null
    return temporaryReturn?.href || ""
  }

  async function completeReturn(url, allowHandoff) {
    const params = url.searchParams
    const state = params.get("state") || ""
    const code = params.get("code")
    const result = code || params.get("error")
    const matchesReturn =
      url.origin + url.pathname === redirectUri &&
      !url.username &&
      !url.password &&
      params.getAll("state").length === 1 &&
      /^[A-Za-z0-9_-]{43}$/.test(state) &&
      params.getAll("code").length + params.getAll("error").length === 1 &&
      result &&
      result.length <= 8192 &&
      (!params.has("iss") ||
        (params.getAll("iss").length === 1 && params.get("iss") === "https://accounts.spotify.com"))
    if (!matchesReturn)
      throw failure(
        "state",
        "Virheellinen Spotify-paluulinkki. Kopioi koko paluulinkki Safarin kopiointipainikkeella.",
      )
    const profile = readProfile()
    if (!profile.pending) {
      if (!allowHandoff) throw signInAgain()
      // Only a short-lived PKCE code (or an error) and opaque state move between
      // contexts. The original app retains the verifier needed to redeem it.
      const clean = new URL(redirectUri)
      clean.searchParams.set(code ? "code" : "error", result)
      clean.searchParams.set("state", state)
      temporaryReturn = { href: clean.href, until: Date.now() + pendingLifetime }
      throw failure(
        "context",
        "Kirjautuminen palasi eri näkymään. Kopioi paluulinkki Safarista ja liitä se yhteyden aloittaneeseen Äänipöytään.",
      )
    }
    const { pending } = profile
    if (state !== profile.login) {
      throw failure(
        "state",
        "Spotify-paluulinkki ei vastannut aloitettua kirjautumista. Aloita yhdistäminen uudelleen.",
      )
    }
    temporaryReturn = null
    save({ clientId: profile.clientId, login: profile.login })
    if (!(Date.now() - pending.started < pendingLifetime)) throw signInAgain()
    if (params.has("error"))
      throw failure("denied", "Spotify-yhteyttä ei hyväksytty. Voit yhdistää uudelleen.")
    if (!code || !pending.verifier || !clientPattern.test(profile.clientId)) throw signInAgain()
    await exchange(profile, {
      grant_type: "authorization_code",
      code,
      code_verifier: pending.verifier,
      redirect_uri: redirectUri,
    })
    return true
  }

  async function handleCallback() {
    const url = new URL(location.href)
    if (!url.searchParams.has("code") && !url.searchParams.has("error")) return false
    const clean = new URL(url.href)
    for (const key of ["code", "state", "error", "error_description", "iss"]) clean.searchParams.delete(key)
    history.replaceState(history.state, "", clean.pathname + clean.search + clean.hash)
    return completeReturn(url, true)
  }

  async function finishFromLink(input) {
    let url
    try {
      url = new URL(String(input).trim())
    } catch {
      throw failure("state", "Liitä Safarista kopioitu kokonainen paluulinkki.")
    }
    return completeReturn(url, false)
  }

  async function accessToken(profile, rejectedToken) {
    if (!profile.token?.refresh) throw signInAgain()
    if (profile.token.expiresAt > Date.now() + 30000 && profile.token.access !== rejectedToken)
      return profile.token.access
    if (!refreshing || refreshing.login !== profile.login) {
      const refresh = exchange(profile, { grant_type: "refresh_token", refresh_token: profile.token.refresh })
      refreshing = { login: profile.login, refresh }
    }
    const pending = refreshing
    try {
      return (await pending.refresh).access
    } finally {
      if (refreshing === pending) refreshing = null
    }
  }

  async function player(path, method = "GET") {
    const session = readProfile()
    checkCooldown()
    let rejectedToken
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = readProfile()
      if (current.login !== session.login) throw signInAgain()
      const access = await accessToken(current, rejectedToken)
      if (readProfile().login !== session.login) throw signInAgain()
      const response = await request(playerUrl + path, {
        method,
        headers: { Authorization: "Bearer " + access },
      })
      if (readProfile().login !== session.login) throw signInAgain()
      if (response.status === 401) {
        rejectedToken = access
        if (attempt === 0) continue
        if (readProfile().token?.access === access) disconnect()
        throw signInAgain()
      }
      if (response.status === 403)
        throw failure(
          "forbidden",
          "Spotify esti ohjauksen. Tarkista Premium, sovelluksen käyttöoikeus ja valitun laitteen ohjattavuus.",
        )
      if (response.status === 404)
        throw failure(
          "no_device",
          "Spotify ei tavoittanut toistolaitetta. Avaa Spotify iPhonessa, käynnistä kappale ja päivitä laitelista.",
        )
      if (!response.ok)
        throw failure("api", "Spotify vastasi virheellä " + response.status + ". Yritä uudelleen.")
      if (response.status === 204 || method !== "GET") return null
      return response.json().catch(() => {
        throw failure("api", "Spotifyn vastausta ei voitu lukea.")
      })
    }
  }

  async function command(action, deviceId) {
    if (!["play", "pause", "next", "previous"].includes(action))
      throw failure("action", "Tuntematon Spotify-komento.")
    if (typeof deviceId !== "string" || !deviceId.trim())
      throw failure("device", "Valitse ensin ohjattava Spotify-laite.")
    const query = new URLSearchParams({ device_id: deviceId.trim() })
    const method = action === "next" || action === "previous" ? "POST" : "PUT"
    await player("/" + action + "?" + query, method)
  }

  window.SpotifyRemote = Object.freeze({
    getStatus,
    connect,
    disconnect,
    handleCallback,
    getReturnLink,
    finishFromLink,
    command,
    getDevices: async () => (await player("/devices"))?.devices || [],
    getPlayback: () => player("?additional_types=track,episode"),
  })
})()
