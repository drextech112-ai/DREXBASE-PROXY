import express from "express"
import cors from "cors"
import crypto from "crypto"
import { MongoClient } from "mongodb"

/* =========================================================
   DEXA XD SYSTEM - DSR API
   VERCEL EDITION
   ========================================================= */

const app = express()

app.disable("x-powered-by")

/* =========================================================
   CONFIG
   ========================================================= */

app.use(cors())

app.use(express.json({
  limit: "10mb"
}))

app.use(express.urlencoded({
  extended: true,
  limit: "10mb"
}))

/* =========================================================
   PRIVATE CREDENTIALS
   ========================================================= */

const API_KEY =
  "DSR_9fA7xQwLmP2vNcY8kRtB4sZhE6uJiX3mAaT1oP==CREATED-BY-DREXMOND"

const MONGO_URL =
  "mongodb+srv://Demon-slayer:xx26bGZt0ujXdGvQ@cluster0.xmdvwco.mongodb.net/?appName=Cluster0"

/* =========================================================
   DATABASE
   ========================================================= */

let mongoClient = null
let database = null
let mongoConnection = null

async function getDatabase() {

  if (database) {
    return database
  }

  if (!mongoClient) {

    mongoClient = new MongoClient(MONGO_URL, {
      maxPoolSize: 10,
      minPoolSize: 0,
      maxIdleTimeMS: 30000,
      retryWrites: true,
      retryReads: true,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000
    })
  }

  if (!mongoConnection) {

    mongoConnection = mongoClient.connect()
      .then(() => {
        database = mongoClient.db("demonSlayer")
        console.log("✅ MongoDB Connected")
        return database
      })
      .catch(error => {
        mongoConnection = null
        console.error("❌ MongoDB Connection Error:", error)
        throw error
      })
  }

  return mongoConnection
}

/* =========================================================
   SMART HIGH-SPEED CACHE
   ========================================================= */

const DOCUMENT_FRESH_TTL = 1000 * 60 * 5
const DOCUMENT_STALE_TTL = 1000 * 60 * 15
const COLLECTION_FRESH_TTL = 1000 * 60 * 2
const COLLECTION_STALE_TTL = 1000 * 60 * 5
const MAX_CACHE_ENTRIES = 500

const CACHE = new Map()
const IN_FLIGHT = new Map()

function getCacheKey(collection, id = "ALL") {
  return `${collection}:${id}`
}

function setCache(key, value, freshTTL, staleTTL) {
  const now = Date.now()
  CACHE.delete(key)
  CACHE.set(key, {
    value,
    createdAt: now,
    freshUntil: now + freshTTL,
    staleUntil: now + staleTTL,
    lastAccess: now
  })
  enforceCacheLimit()
}

function getCache(key) {
  const entry = CACHE.get(key)
  if (!entry) return null
  const now = Date.now()
  if (now > entry.staleUntil) {
    CACHE.delete(key)
    return null
  }
  entry.lastAccess = now
  CACHE.delete(key)
  CACHE.set(key, entry)
  return {
    value: entry.value,
    fresh: now <= entry.freshUntil,
    stale: now > entry.freshUntil
  }
}

function enforceCacheLimit() {
  if (CACHE.size <= MAX_CACHE_ENTRIES) return
  const entries = [...CACHE.entries()].sort((a, b) => a[1].lastAccess - b[1].lastAccess)
  const removeCount = CACHE.size - MAX_CACHE_ENTRIES
  for (let i = 0; i < removeCount; i++) {
    CACHE.delete(entries[i][0])
  }
}

function deleteCache(collection, id) {
  CACHE.delete(getCacheKey(collection, id))
  CACHE.delete(getCacheKey(collection))
}

function deleteCollectionCache(collection) {
  const prefix = `${collection}:`
  for (const key of CACHE.keys()) {
    if (key.startsWith(prefix)) {
      CACHE.delete(key)
    }
  }
}

function cleanExpiredCache() {
  const now = Date.now()
  for (const [key, entry] of CACHE.entries()) {
    if (now > entry.staleUntil) {
      CACHE.delete(key)
    }
  }
}

const cleanupTimer = setInterval(cleanExpiredCache, 60000)
if (typeof cleanupTimer.unref === "function") {
  cleanupTimer.unref()
}

async function deduplicated(key, operation) {
  const existing = IN_FLIGHT.get(key)
  if (existing) return existing
  const promise = Promise.resolve().then(operation).finally(() => {
    IN_FLIGHT.delete(key)
  })
  IN_FLIGHT.set(key, promise)
  return promise
}

/* =========================================================
   SECURITY
   ========================================================= */

function secureCompare(a, b) {
  const bufferA = Buffer.from(String(a))
  const bufferB = Buffer.from(String(b))
  if (bufferA.length !== bufferB.length) return false
  return crypto.timingSafeEqual(bufferA, bufferB)
}

function apiKeyMiddleware(req, res, next) {
  try {
    const providedKey =
      req.headers["x-api-key"] ||
      req.headers["authorization"]?.replace(/^Bearer\s+/i, "") ||
      req.query.api_key

    if (!providedKey) {
      return res.status(403).json({
        success: false,
        status: 403,
        message: "FORBIDDEN - DEXA XD SYSTEM - DSR API"
      })
    }

    const isValid = secureCompare(providedKey, API_KEY)

    if (!isValid) {
      return res.status(403).json({
        success: false,
        status: 403,
        message: "FORBIDDEN - DEXA XD SYSTEM - DSR API"
      })
    }

    next()
  } catch (error) {
    return res.status(403).json({
      success: false,
      status: 403,
      message: "FORBIDDEN - DEXA XD SYSTEM - DSR API"
    })
  }
}

app.use(apiKeyMiddleware)

/* =========================================================
   RATE LIMIT
   ========================================================= */

const requests = new Map()
const RATE_LIMIT_WINDOW = 60 * 1000
const RATE_LIMIT_MAX = 120

function rateLimit(req, res, next) {
  const forwarded = req.headers["x-forwarded-for"]
  const ip = typeof forwarded === "string"
    ? forwarded.split(",")[0].trim()
    : req.socket.remoteAddress || "unknown"

  const now = Date.now()
  const previous = requests.get(ip) || []
  const timestamps = previous.filter(time => now - time < RATE_LIMIT_WINDOW)
  timestamps.push(now)
  requests.set(ip, timestamps)

  if (timestamps.length > RATE_LIMIT_MAX) {
    return res.status(429).json({
      success: false,
      status: 429,
      message: "Too many requests"
    })
  }

  next()
}

app.use(rateLimit)

/* =========================================================
   HELPERS
   ========================================================= */

function cleanDoc(doc) {
  if (!doc) return null
  const { _id, ...rest } = doc
  return { id: _id, ...rest }
}

function applySpecialFields(old = {}, data = {}) {
  const result = { ...data }
  for (const key in data) {
    if (typeof data[key] === "object" && data[key] !== null && data[key].__op === "inc") {
      result[key] = Number(old[key] || 0) + Number(data[key].value || 0)
    }
  }
  return result
}

function validateInput(value) {
  return (typeof value === "string" && value.length > 0 && value.length < 200)
}

/* =========================================================
   HEALTH CHECK
   ========================================================= */

app.get("/", async (req, res) => {
  res.json({
    success: true,
    name: "DEXA XD SYSTEM - DSR API",
    status: "ONLINE",
    secured: true,
    cache: true,
    cacheMode: "SMART-Stale-While-Revalidate",
    platform: "VERCEL"
  })
})

/* =========================================================
   GET SINGLE DOCUMENT
   ========================================================= */

app.get("/get/:collection/:id", async (req, res) => {
  try {
    const { collection, id } = req.params
    if (!validateInput(collection) || !validateInput(id)) {
      return res.status(400).json({ error: "Invalid parameters" })
    }

    const cacheKey = getCacheKey(collection, id)
    const cached = getCache(cacheKey)

    if (cached && cached.fresh) {
      return res.json({ cached: true, stale: false, exists: true, data: cached.value })
    }

    if (cached && cached.stale) {
      deduplicated(`refresh:${cacheKey}`, async () => {
        const database = await getDatabase()
        const data = await database.collection(collection).findOne({ _id: id })
        if (data) {
          setCache(cacheKey, cleanDoc(data), DOCUMENT_FRESH_TTL, DOCUMENT_STALE_TTL)
        } else {
          CACHE.delete(cacheKey)
        }
      }).catch(() => {})
      return res.json({ cached: true, stale: true, exists: true, data: cached.value })
    }

    const result = await deduplicated(`query:${cacheKey}`, async () => {
      const database = await getDatabase()
      const data = await database.collection(collection).findOne({ _id: id })
      if (!data) return null
      const cleaned = cleanDoc(data)
      setCache(cacheKey, cleaned, DOCUMENT_FRESH_TTL, DOCUMENT_STALE_TTL)
      return cleaned
    })

    if (!result) {
      return res.json({ exists: false })
    }

    return res.json({ cached: false, stale: false, exists: true, data: result })
  } catch (err) {
    return res.status(500).json({ error: "GET FAILED" })
  }
})

/* =========================================================
   GET ALL DOCUMENTS
   ========================================================= */

app.get("/getAll/:collection", async (req, res) => {
  try {
    const { collection } = req.params
    if (!validateInput(collection)) {
      return res.status(400).json({ error: "Invalid collection" })
    }

    const cacheKey = getCacheKey(collection)
    const cached = getCache(cacheKey)

    if (cached && cached.fresh) {
      return res.json({ cached: true, stale: false, count: cached.value.length, data: cached.value })
    }

    if (cached && cached.stale) {
      deduplicated(`refresh:${cacheKey}`, async () => {
        const database = await getDatabase()
        const docs = await database.collection(collection).find().toArray()
        const cleaned = docs.map(cleanDoc)
        setCache(cacheKey, cleaned, COLLECTION_FRESH_TTL, COLLECTION_STALE_TTL)
      }).catch(() => {})
      return res.json({ cached: true, stale: true, count: cached.value.length, data: cached.value })
    }

    const cleaned = await deduplicated(`query:${cacheKey}`, async () => {
      const database = await getDatabase()
      const docs = await database.collection(collection).find().toArray()
      const result = docs.map(cleanDoc)
      setCache(cacheKey, result, COLLECTION_FRESH_TTL, COLLECTION_STALE_TTL)
      return result
    })

    return res.json({ cached: false, stale: false, count: cleaned.length, data: cleaned })
  } catch (err) {
    return res.status(500).json({ error: "GET ALL FAILED" })
  }
})

/* =========================================================
   CREATE / SET DOCUMENT
   ========================================================= */

app.post("/set/:collection/:id", async (req, res) => {
  try {
    const { collection, id } = req.params
    if (!validateInput(collection) || !validateInput(id)) {
      return res.status(400).json({ error: "Invalid parameters" })
    }

    let { data, merge } = req.body
    if (!data) data = req.body
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return res.status(400).json({ error: "Invalid data" })
    }

    const database = await getDatabase()
    const ref = database.collection(collection)

    if (merge) {
      const old = await ref.findOne({ _id: id }) || {}
      let newData = { ...old, ...data }
      newData = applySpecialFields(old, newData)
      newData.id = id
      await ref.updateOne({ _id: id }, { $set: newData }, { upsert: true })
    } else {
      let newData = { ...data, id }
      newData = applySpecialFields({}, newData)
      await ref.replaceOne({ _id: id }, newData, { upsert: true })
    }

    deleteCollectionCache(collection)
    CACHE.delete(getCacheKey(collection, id))
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: "SET FAILED" })
  }
})

/* =========================================================
   UPDATE DOCUMENT
   ========================================================= */

app.patch("/update/:collection/:id", async (req, res) => {
  try {
    const { collection, id } = req.params
    if (!validateInput(collection) || !validateInput(id)) {
      return res.status(400).json({ error: "Invalid parameters" })
    }

    let { data } = req.body
    if (!data) data = req.body
    if (!data || typeof data !== "object") {
      return res.status(400).json({ error: "Invalid data" })
    }

    const database = await getDatabase()
    const ref = database.collection(collection)
    const old = await ref.findOne({ _id: id }) || {}
    let newData = applySpecialFields(old, data)
    newData.id = id
    await ref.updateOne({ _id: id }, { $set: newData }, { upsert: false })

    deleteCollectionCache(collection)
    CACHE.delete(getCacheKey(collection, id))
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: "UPDATE FAILED" })
  }
})

/* =========================================================
   DELETE DOCUMENT
   ========================================================= */

app.delete("/delete/:collection/:id", async (req, res) => {
  try {
    const { collection, id } = req.params
    if (!validateInput(collection) || !validateInput(id)) {
      return res.status(400).json({ error: "Invalid parameters" })
    }

    const database = await getDatabase()
    await database.collection(collection).deleteOne({ _id: id })

    deleteCollectionCache(collection)
    CACHE.delete(getCacheKey(collection, id))
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: "DELETE FAILED" })
  }
})

/* =========================================================
   REGISTER ENDPOINT (Special)
   ========================================================= */

app.post("/register", async (req, res) => {
  try {
    const { id, data } = req.body
    if (!id || !data) {
      return res.status(400).json({ error: "Missing id or data" })
    }

    const database = await getDatabase()
    const ref = database.collection("player")
    const newData = { ...data, id }
    await ref.replaceOne({ _id: id }, newData, { upsert: true })

    deleteCollectionCache("player")
    CACHE.delete(getCacheKey("player", id))
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: "REGISTER FAILED" })
  }
})

/* =========================================================
   PLAYER ENDPOINTS
   ========================================================= */

app.get("/player/:id", async (req, res) => {
  try {
    const { id } = req.params
    const database = await getDatabase()
    const data = await database.collection("player").findOne({ _id: id })
    if (!data) return res.json({ exists: false })
    res.json({ exists: true, data: cleanDoc(data) })
  } catch (err) {
    res.status(500).json({ error: "GET PLAYER FAILED" })
  }
})

app.patch("/player/:id", async (req, res) => {
  try {
    const { id } = req.params
    const data = req.body
    if (!data || typeof data !== "object") {
      return res.status(400).json({ error: "Invalid data" })
    }

    const database = await getDatabase()
    const ref = database.collection("player")
    const old = await ref.findOne({ _id: id }) || {}
    let newData = applySpecialFields(old, data)
    newData.id = id
    await ref.updateOne({ _id: id }, { $set: newData })

    deleteCollectionCache("player")
    CACHE.delete(getCacheKey("player", id))
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: "UPDATE PLAYER FAILED" })
  }
})

app.delete("/player/:id", async (req, res) => {
  try {
    const { id } = req.params
    const database = await getDatabase()
    await database.collection("player").deleteOne({ _id: id })
    deleteCollectionCache("player")
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: "DELETE PLAYER FAILED" })
  }
})

app.get("/players", async (req, res) => {
  try {
    const database = await getDatabase()
    const docs = await database.collection("player").find().toArray()
    const cleaned = docs.map(cleanDoc)
    res.json({ count: cleaned.length, data: cleaned })
  } catch (err) {
    res.status(500).json({ error: "GET PLAYERS FAILED" })
  }
})

/* =========================================================
   404
   ========================================================= */

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint not found"
  })
})

/* =========================================================
   EXPORT FOR VERCEL
   ========================================================= */

export default app