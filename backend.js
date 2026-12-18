import express from "express"
import crypto from "crypto"
import { MongoClient } from "mongodb"
import Busboy from "busboy" 
import axios from "axios"   
import FormData from "form-data" 
// 🔥 STRICT FIX: Import namespace to prevent top-level crash
import * as FileType from "file-type" 

const app = express()

app.disable("x-powered-by")
app.set("trust proxy", true)

// =============================================================
// CORS: Explicitly allow the Internal Secret header
// =============================================================
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Internal-Secret")
  res.setHeader("Access-Control-Max-Age", "86400")

  if (req.method === "OPTIONS") {
    return res.status(204).end()
  }

  next()
})

app.use(express.json({
  limit: "10mb"
}))

app.use(express.urlencoded({
  extended: true,
  limit: "10mb"
}))

const API_KEY =
  "DSR_9fA7xQwLmP2vNcY8kRtB4sZhE6uJiX3mAaT1oP==CREATED-BY-DREXMOND"

const MONGO_URL =
  "mongodb+srv://Demon-slayer:xx26bGZt0ujXdGvQ@cluster0.xmdvwco.mongodb.net/?appName=Cluster0"

let mongoClient =
  globalThis.__BEYONX_MONGO_CLIENT || null

let database =
  globalThis.__BEYONX_MONGO_DATABASE || null

let mongoConnection =
  globalThis.__BEYONX_MONGO_CONNECTION || null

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
      connectTimeoutMS: 10000,
      appName: "BEYONX-XSD-API"
    })

    globalThis.__BEYONX_MONGO_CLIENT = mongoClient
  }

  if (!mongoConnection) {
    mongoConnection = mongoClient
      .connect()
      .then(() => {
        database = mongoClient.db("demonSlayer")
        globalThis.__BEYONX_MONGO_DATABASE = database

        console.log("MongoDB Connected - Powered By Beyonx XSD")

        return database
      })
      .catch(error => {
        mongoConnection = null
        globalThis.__BEYONX_MONGO_CONNECTION = null
        console.error("MongoDB Connection Error:", error)
        throw error
      })

    globalThis.__BEYONX_MONGO_CONNECTION = mongoConnection
  }

  return mongoConnection
}

const DOCUMENT_FRESH_TTL = 1000 * 60 * 5
const DOCUMENT_STALE_TTL = 1000 * 60 * 15
const COLLECTION_FRESH_TTL = 1000 * 60 * 2
const COLLECTION_STALE_TTL = 1000 * 60 * 5
const MAX_CACHE_ENTRIES = 500

const CACHE =
  globalThis.__BEYONX_CACHE ||
  new Map()

const IN_FLIGHT =
  globalThis.__BEYONX_IN_FLIGHT ||
  new Map()

const RATE_REQUESTS =
  globalThis.__BEYONX_RATE_REQUESTS ||
  new Map()

globalThis.__BEYONX_CACHE = CACHE
globalThis.__BEYONX_IN_FLIGHT = IN_FLIGHT
globalThis.__BEYONX_RATE_REQUESTS = RATE_REQUESTS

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

  if (!entry) {
    return null
  }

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
  if (CACHE.size <= MAX_CACHE_ENTRIES) {
    return
  }

  const entries = [...CACHE.entries()]
    .sort(
      (a, b) =>
        a[1].lastAccess -
        b[1].lastAccess
    )

  const removeCount =
    CACHE.size -
    MAX_CACHE_ENTRIES

  for (
    let i = 0;
    i < removeCount;
    i++
  ) {
    CACHE.delete(entries[i][0])
  }
}

function deleteCache(collection, id) {
  CACHE.delete(
    getCacheKey(collection, id)
  )

  CACHE.delete(
    getCacheKey(collection)
  )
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

  for (
    const [key, entry] of CACHE.entries()
  ) {
    if (now > entry.staleUntil) {
      CACHE.delete(key)
    }
  }
}

const RATE_LIMIT_WINDOW = 60 * 1000
const RATE_LIMIT_MAX = 120

function cleanRateLimitMemory() {
  const now = Date.now()

  for (
    const [ip, timestamps] of RATE_REQUESTS.entries()
  ) {
    const valid = timestamps.filter(
      time =>
        now - time <
        RATE_LIMIT_WINDOW
    )

    if (valid.length === 0) {
      RATE_REQUESTS.delete(ip)
    } else {
      RATE_REQUESTS.set(ip, valid)
    }
  }
}

const cleanupTimer = setInterval(() => {
  cleanExpiredCache()
  cleanRateLimitMemory()
}, 60000)

if (typeof cleanupTimer.unref === "function") {
  cleanupTimer.unref()
}

async function deduplicated(key, operation) {
  const existing = IN_FLIGHT.get(key)

  if (existing) {
    return existing
  }

  const promise = Promise.resolve()
    .then(operation)
    .finally(() => {
      IN_FLIGHT.delete(key)
    })

  IN_FLIGHT.set(key, promise)

  return promise
}

function secureCompare(a, b) {
  const bufferA = Buffer.from(String(a))
  const bufferB = Buffer.from(String(b))

  if (bufferA.length !== bufferB.length) {
    return false
  }

  return crypto.timingSafeEqual(
    bufferA,
    bufferB
  )
}

const INTERNAL_SECRET = "DSR_INTERNAL_BOT_SECRET_9384x7"

function apiKeyMiddleware(req, res, next) {
  try {
    // 1. STRICT WEBSITE BYPASS (Bypass keys for your domain)
    const host = req.headers.host || "";
    const referer = req.headers.referer || "";
    if (host.includes("real-drex-dsr-api.vercel.app") && referer.includes("demon-slayer.rf.gd") || referer.includes("kimetsu-no-tensei.cc")) {
      return next();
    }

    // 2. STRICT BOT REQUIREMENT (Both Keys REQUIRED)
    const providedKey = req.headers["x-api-key"] || req.headers["authorization"]?.replace(/^Bearer\s+/i, "") || req.query.api_key;
    const providedSecret = req.headers["x-internal-secret"];

    if (!providedKey || !providedSecret) {
      return res.status(403).json({
        success: false,
        status: 403,
        message: "FORBIDDEN - Powered By Beyonx XSD"
      });
    }

    const isKeyValid = secureCompare(providedKey, API_KEY);
    const isSecretValid = secureCompare(providedSecret, INTERNAL_SECRET);

    if (!isKeyValid || !isSecretValid) {
      return res.status(403).json({
        success: false,
        status: 403,
        message: "FORBIDDEN - Powered By Beyonx XSD"
      });
    }

    next();
  } catch {
    return res.status(403).json({
      success: false,
      status: 403,
      message: "FORBIDDEN - Powered By Beyonx XSD"
    });
  }
}

function rateLimit(req, res, next) {
  const forwarded =
    req.headers["x-forwarded-for"]

  const ip =
    typeof forwarded === "string"
      ? forwarded.split(",")[0].trim()
      : req.ip ||
        req.socket.remoteAddress ||
        "unknown"

  const now = Date.now()

  const previous =
    RATE_REQUESTS.get(ip) ||
    []

  const timestamps =
    previous.filter(
      time =>
        now - time <
        RATE_LIMIT_WINDOW
    )

  timestamps.push(now)

  RATE_REQUESTS.set(
    ip,
    timestamps
  )

  if (
    timestamps.length >
    RATE_LIMIT_MAX
  ) {
    return res.status(429).json({
      success: false,
      status: 429,
      message: "Too many requests"
    })
  }

  next()
}

function cleanDoc(doc) {
  if (!doc) {
    return null
  }

  const {
    _id,
    ...rest
  } = doc

  return {
    id: _id,
    ...rest
  }
}

function applySpecialFields(old = {}, data = {}) {
  const result = {
    ...data
  }

  for (const key in data) {
    if (
      typeof data[key] === "object" &&
      data[key] !== null &&
      !Array.isArray(data[key]) &&
      data[key].__op === "inc"
    ) {
      result[key] =
        Number(old[key] || 0) +
        Number(data[key].value || 0)
    }
  }

  return result
}

function validateInput(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length < 200
  )
}

app.use(apiKeyMiddleware)
app.use(rateLimit)

app.get("/", (req, res) => {
  res.json({
    success: true,
    name: "Powered By Beyonx XSD",
    status: "ONLINE",
    secured: true,
    cache: true,
    cacheMode: "SMART-STALE-WHILE-REVALIDATE",
    platform: "VERCEL"
  })
})

app.get(
  "/get/:collection/:id",
  async (req, res) => {
    try {
      const {
        collection,
        id
      } = req.params

      if (
        !validateInput(collection) ||
        !validateInput(id)
      ) {
        return res.status(400).json({
          error: "Invalid parameters"
        })
      }

      const cacheKey =
        getCacheKey(
          collection,
          id
        )

      const cached =
        getCache(cacheKey)

      if (
        cached &&
        cached.fresh
      ) {
        return res.json({
          cached: true,
          stale: false,
          exists: true,
          data: cached.value
        })
      }

      if (
        cached &&
        cached.stale
      ) {
        void deduplicated(
          `refresh:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const data =
              await database
                .collection(collection)
                .findOne({
                  _id: id
                })

            if (data) {
              setCache(
                cacheKey,
                cleanDoc(data),
                DOCUMENT_FRESH_TTL,
                DOCUMENT_STALE_TTL
              )
            } else {
              CACHE.delete(cacheKey)
            }
          }
        ).catch(error => {
          console.error(
            "BACKGROUND CACHE REFRESH ERROR:",
            error
          )
        })

        return res.json({
          cached: true,
          stale: true,
          exists: true,
          data: cached.value
        })
      }

      const result =
        await deduplicated(
          `query:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const data =
              await database
                .collection(collection)
                .findOne({
                  _id: id
                })

            if (!data) {
              return null
            }

            const cleaned =
              cleanDoc(data)

            setCache(
              cacheKey,
              cleaned,
              DOCUMENT_FRESH_TTL,
              DOCUMENT_STALE_TTL
            )

            return cleaned
          }
        )

      if (!result) {
        return res.json({
          exists: false
        })
      }

      return res.json({
        cached: false,
        stale: false,
        exists: true,
        data: result
      })
    } catch (error) {
      console.error(
        "GET ERROR:",
        error
      )

      return res.status(500).json({
        error: "GET FAILED"
      })
    }
  }
)

app.get(
  "/getAll/:collection",
  async (req, res) => {
    try {
      const {
        collection
      } = req.params

      if (!validateInput(collection)) {
        return res.status(400).json({
          error: "Invalid collection"
        })
      }

      const cacheKey =
        getCacheKey(collection)

      const cached =
        getCache(cacheKey)

      if (
        cached &&
        cached.fresh
      ) {
        return res.json({
          cached: true,
          stale: false,
          count: cached.value.length,
          data: cached.value
        })
      }

      if (
        cached &&
        cached.stale
      ) {
        void deduplicated(
          `refresh:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const docs =
              await database
                .collection(collection)
                .find()
                .toArray()

            const cleaned =
              docs.map(cleanDoc)

            setCache(
              cacheKey,
              cleaned,
              COLLECTION_FRESH_TTL,
              COLLECTION_STALE_TTL
            )
          }
        ).catch(error => {
          console.error(
            "BACKGROUND COLLECTION REFRESH ERROR:",
            error
          )
        })

        return res.json({
          cached: true,
          stale: true,
          count: cached.value.length,
          data: cached.value
        })
      }

      const cleaned =
        await deduplicated(
          `query:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const docs =
              await database
                .collection(collection)
                .find()
                .toArray()

            const result =
              docs.map(cleanDoc)

            setCache(
              cacheKey,
              result,
              COLLECTION_FRESH_TTL,
              COLLECTION_STALE_TTL
            )

            return result
          }
        )

      return res.json({
        cached: false,
        stale: false,
        count: cleaned.length,
        data: cleaned
      })
    } catch (error) {
      console.error(
        "GET ALL ERROR:",
        error
      )

      return res.status(500).json({
        error: "GET ALL FAILED"
      })
    }
  }
)

app.post(
  "/set/:collection/:id",
  async (req, res) => {
    try {
      const {
        collection,
        id
      } = req.params

      if (
        !validateInput(collection) ||
        !validateInput(id)
      ) {
        return res.status(400).json({
          error: "Invalid parameters"
        })
      }

      let {
        data,
        merge
      } = req.body

      if (!data) {
        data = req.body
      }

      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data)
      ) {
        return res.status(400).json({
          error: "Invalid data"
        })
      }

      const database =
        await getDatabase()

      const ref =
        database.collection(collection)

      if (merge) {
        const old =
          await ref.findOne({
            _id: id
          }) || {}

        const {
          _id,
          ...oldWithoutId
        } = old

        let newData = {
          ...oldWithoutId,
          ...data
        }

        newData =
          applySpecialFields(
            old,
            newData
          )

        newData.id = id

        await ref.updateOne(
          {
            _id: id
          },
          {
            $set: newData
          },
          {
            upsert: true
          }
        )
      } else {
        let newData = {
          ...data,
          id
        }

        newData =
          applySpecialFields(
            {},
            newData
          )

        await ref.replaceOne(
          {
            _id: id
          },
          newData,
          {
            upsert: true
          }
        )
      }

      deleteCollectionCache(collection)

      CACHE.delete(
        getCacheKey(
          collection,
          id
        )
      )

      return res.json({
        success: true
      })
    } catch (error) {
      console.error(
        "SET ERROR:",
        error
      )

      return res.status(500).json({
        error: "SET FAILED"
      })
    }
  }
)

app.patch(
  "/update/:collection/:id",
  async (req, res) => {
    try {
      const {
        collection,
        id
      } = req.params

      if (
        !validateInput(collection) ||
        !validateInput(id)
      ) {
        return res.status(400).json({
          error: "Invalid parameters"
        })
      }

      let {
        data
      } = req.body

      if (!data) {
        data = req.body
      }

      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data)
      ) {
        return res.status(400).json({
          error: "Invalid data"
        })
      }

      const database =
        await getDatabase()

      const ref =
        database.collection(collection)

      const old =
        await ref.findOne({
          _id: id
        }) || {}

      const newData =
        applySpecialFields(
          old,
          data
        )

      newData.id = id

      await ref.updateOne(
        {
          _id: id
        },
        {
          $set: newData
        },
        {
          upsert: false
        }
      )

      deleteCollectionCache(collection)

      CACHE.delete(
        getCacheKey(
          collection,
          id
        )
      )

      return res.json({
        success: true
      })
    } catch (error) {
      console.error(
        "UPDATE ERROR:",
        error
      )

      return res.status(500).json({
        error: "UPDATE FAILED"
      })
    }
  }
)

app.delete(
  "/delete/:collection/:id",
  async (req, res) => {
    try {
      const {
        collection,
        id
      } = req.params

      if (
        !validateInput(collection) ||
        !validateInput(id)
      ) {
        return res.status(400).json({
          error: "Invalid parameters"
        })
      }

      const database =
        await getDatabase()

      await database
        .collection(collection)
        .deleteOne({
          _id: id
        })

      deleteCollectionCache(collection)

      CACHE.delete(
        getCacheKey(
          collection,
          id
        )
      )

      return res.json({
        success: true
      })
    } catch (error) {
      console.error(
        "DELETE ERROR:",
        error
      )

      return res.status(500).json({
        error: "DELETE FAILED"
      })
    }
  }
)

app.post(
  "/register",
  async (req, res) => {
    try {
      const {
        id,
        data
      } = req.body

      if (
        !id ||
        !data ||
        typeof data !== "object"
      ) {
        return res.status(400).json({
          error: "Missing id or data"
        })
      }

      const database =
        await getDatabase()

      const ref =
        database.collection("player")

      const newData = {
        ...data,
        id
      }

      await ref.replaceOne(
        {
          _id: id
        },
        newData,
        {
          upsert: true
        }
      )

      deleteCollectionCache("player")

      CACHE.delete(
        getCacheKey(
          "player",
          id
        )
      )

      return res.json({
        success: true
      })
    } catch (error) {
      console.error(
        "REGISTER ERROR:",
        error
      )

      return res.status(500).json({
        error: "REGISTER FAILED"
      })
    }
  }
)

app.get(
  "/player/:id",
  async (req, res) => {
    try {
      const {
        id
      } = req.params

      if (!validateInput(id)) {
        return res.status(400).json({
          error: "Invalid player ID"
        })
      }

      const cacheKey =
        getCacheKey(
          "player",
          id
        )

      const cached =
        getCache(cacheKey)

      if (
        cached &&
        cached.fresh
      ) {
        return res.json({
          cached: true,
          stale: false,
          exists: true,
          data: cached.value
        })
      }

      if (
        cached &&
        cached.stale
      ) {
        void deduplicated(
          `refresh:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const data =
              await database
                .collection("player")
                .findOne({
                  _id: id
                })

            if (data) {
              setCache(
                cacheKey,
                cleanDoc(data),
                DOCUMENT_FRESH_TTL,
                DOCUMENT_STALE_TTL
              )
            } else {
              CACHE.delete(cacheKey)
            }
          }
        ).catch(error => {
          console.error(
            "PLAYER BACKGROUND REFRESH ERROR:",
            error
          )
        })

        return res.json({
          cached: true,
          stale: true,
          exists: true,
          data: cached.value
        })
      }

      const data =
        await deduplicated(
          `query:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const player =
              await database
                .collection("player")
                .findOne({
                  _id: id
                })

            if (!player) {
              return null
            }

            const cleaned =
              cleanDoc(player)

            setCache(
              cacheKey,
              cleaned,
              DOCUMENT_FRESH_TTL,
              DOCUMENT_STALE_TTL
            )

            return cleaned
          }
        )

      if (!data) {
        return res.json({
          exists: false
        })
      }

      return res.json({
        cached: false,
        stale: false,
        exists: true,
        data
      })
    } catch (error) {
      console.error(
        "GET PLAYER ERROR:",
        error
      )

      return res.status(500).json({
        error: "GET PLAYER FAILED"
      })
    }
  }
)

app.patch(
  "/player/:id",
  async (req, res) => {
    try {
      const {
        id
      } = req.params

      const data =
        req.body

      if (
        !validateInput(id) ||
        !data ||
        typeof data !== "object" ||
        Array.isArray(data)
      ) {
        return res.status(400).json({
          error: "Invalid data"
        })
      }

      const database =
        await getDatabase()

      const ref =
        database.collection("player")

      const old =
        await ref.findOne({
          _id: id
        }) || {}

      const newData =
        applySpecialFields(
          old,
          data
        )

      newData.id = id

      await ref.updateOne(
        {
          _id: id
        },
        {
          $set: newData
        }
      )

      deleteCollectionCache("player")

      CACHE.delete(
        getCacheKey(
          "player",
          id
        )
      )

      return res.json({
        success: true
      })
    } catch (error) {
      console.error(
        "UPDATE PLAYER ERROR:",
        error
      )

      return res.status(500).json({
        error: "UPDATE PLAYER FAILED"
      })
    }
  }
)

app.delete(
  "/player/:id",
  async (req, res) => {
    try {
      const {
        id
      } = req.params

      if (!validateInput(id)) {
        return res.status(400).json({
          error: "Invalid player ID"
        })
      }

      const database =
        await getDatabase()

      await database
        .collection("player")
        .deleteOne({
          _id: id
        })

      deleteCollectionCache("player")

      CACHE.delete(
        getCacheKey(
          "player",
          id
        )
      )

      return res.json({
        success: true
      })
    } catch (error) {
      console.error(
        "DELETE PLAYER ERROR:",
        error
      )

      return res.status(500).json({
        error: "DELETE PLAYER FAILED"
      })
    }
  }
)

app.get(
  "/players",
  async (req, res) => {
    try {
      const cacheKey =
        getCacheKey("player")

      const cached =
        getCache(cacheKey)

      if (
        cached &&
        cached.fresh
      ) {
        return res.json({
          cached: true,
          stale: false,
          count: cached.value.length,
          data: cached.value
        })
      }

      if (
        cached &&
        cached.stale
      ) {
        void deduplicated(
          `refresh:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const docs =
              await database
                .collection("player")
                .find()
                .toArray()

            const cleaned =
              docs.map(cleanDoc)

            setCache(
              cacheKey,
              cleaned,
              COLLECTION_FRESH_TTL,
              COLLECTION_STALE_TTL
            )
          }
        ).catch(error => {
          console.error(
            "PLAYERS BACKGROUND REFRESH ERROR:",
            error
          )
        })

        return res.json({
          cached: true,
          stale: true,
          count: cached.value.length,
          data: cached.value
        })
      }

      const cleaned =
        await deduplicated(
          `query:${cacheKey}`,
          async () => {
            const database =
              await getDatabase()

            const docs =
              await database
                .collection("player")
                .find()
                .toArray()

            const result =
              docs.map(cleanDoc)

            setCache(
              cacheKey,
              result,
              COLLECTION_FRESH_TTL,
              COLLECTION_STALE_TTL
            )

            return result
          }
        )

      return res.json({
        cached: false,
        stale: false,
        count: cleaned.length,
        data: cleaned
      })
    } catch (error) {
      console.error(
        "GET PLAYERS ERROR:",
        error
      )

      return res.status(500).json({
        error: "GET PLAYERS FAILED"
      })
    }
  }
)

app.get("/:collection", async (req, res) => {
  try {
    const { collection } = req.params

    if (!validateInput(collection)) {
      return res.status(400).json({
        error: "Invalid collection"
      })
    }

    const cacheKey = getCacheKey(collection)

    const cached = getCache(cacheKey)

    if (cached && cached.fresh) {
      return res.json({
        cached: true,
        stale: false,
        count: cached.value.length,
        data: cached.value
      })
    }

    if (cached && cached.stale) {
      void deduplicated(`refresh:${cacheKey}`, async () => {
        const database = await getDatabase()

        const docs = await database
          .collection(collection)
          .find()
          .toArray()

        const cleaned = docs.map(cleanDoc)

        setCache(cacheKey, cleaned, COLLECTION_FRESH_TTL, COLLECTION_STALE_TTL)
      }).catch(error => {
        console.error("BACKGROUND COLLECTION REFRESH ERROR:", error)
      })

      return res.json({
        cached: true,
        stale: true,
        count: cached.value.length,
        data: cached.value
      })
    }

    const cleaned = await deduplicated(`query:${cacheKey}`, async () => {
      const database = await getDatabase()

      const docs = await database
        .collection(collection)
        .find()
        .toArray()

      const result = docs.map(cleanDoc)

      setCache(cacheKey, result, COLLECTION_FRESH_TTL, COLLECTION_STALE_TTL)

      return result
    })

    return res.json({
      cached: false,
      stale: false,
      count: cleaned.length,
      data: cleaned
    })
  } catch (error) {
    console.error("GET COLLECTION ERROR:", error)

    return res.status(500).json({
      error: "GET COLLECTION FAILED"
    })
  }
})

// =============================================================
// 20-LAYER UPLOAD SYSTEM
// =============================================================

async function uploadCatbox(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const data = new FormData();
    data.append('reqtype', 'fileupload');
    data.append('userhash', '');
    data.append('fileToUpload', buffer, { filename });

    const result = await axios.post('https://catbox.moe/user/api.php', data, {
      headers: { ...data.getHeaders(), 'User-Agent': 'Mozilla/5.0' },
      timeout: 30000
    });
    return result.data || null;
  } catch { return null; }
}

// =============================================================
// 🔥 STRICTLY UPDATED UPLOAD TERMAI FUNCTION
// =============================================================
const termaiKey = "AIzaBj7z2z3xBjsk";
const termaiDomain = 'https://c.termai.cc';

async function uploadTermai(buffer, mimeType = "application/octet-stream") {
  try {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      return null
    }

    let detected = null

    try {
      if (typeof FileType.fileTypeFromBuffer === "function") {
        detected = await FileType.fileTypeFromBuffer(buffer)
      } else if (typeof FileType.fromBuffer === "function") {
        // Compatibility with older file-type versions
        detected = await FileType.fromBuffer(buffer)
      }
    } catch (detectError) {
      console.warn("TERMAI FILE TYPE DETECTION FAILED:", detectError?.message || detectError)
    }

    let ext = detected?.ext || String(mimeType || "").split("/").pop()?.split("+")[0]?.split(";")[0]

    if (!ext || !/^[a-zA-Z0-9]+$/.test(ext)) {
      ext = "bin"
    }

    const formData = new FormData()

    formData.append(
      "file",
      buffer,
      {
        filename: `file.${ext}`,
        contentType: detected?.mime || mimeType || "application/octet-stream"
      }
    )

    const res = await axios.post(
      `${termaiDomain}/api/upload?key=${encodeURIComponent(termaiKey)}`,
      formData,
      {
        headers: {
          ...formData.getHeaders(),
          "User-Agent": "Mozilla/5.0"
        },
        timeout: 30000,
        maxContentLength: 25 * 1024 * 1024,
        maxBodyLength: 25 * 1024 * 1024
      }
    )

    if (res?.data && res.data.status && typeof res.data.path === "string" && res.data.path.length > 0) {
      return res.data.path
    }

    return null
  } catch (error) {
    console.error("TERMAI UPLOAD ERROR:", error?.message || error)
    return null
  }
}

async function uploadLitterBox(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('files', buffer, filename);
    const res = await axios.post('https://litterbox.catbox.moe/resources/internals/api/upload', form, {
      headers: form.getHeaders(),
      timeout: 30000
    });
    if (res?.data?.files?.length > 0) return res.data.files[0].url;
    return null;
  } catch { return null; }
}

async function uploadPixeldrain(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://pixeldrain.com/api/file', form, {
      headers: { ...form.getHeaders() },
      timeout: 30000
    });
    return `https://pixeldrain.com/u/${res.data.id}` || null;
  } catch { return null; }
}

async function uploadGofile(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const serverRes = await axios.get('https://api.gofile.io/getServer', { timeout: 10000 });
    const server = serverRes.data.data.server;
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post(`https://${server}.gofile.io/uploadFile`, form, {
      headers: { ...form.getHeaders() },
      timeout: 30000
    });
    return res?.data?.data?.downloadPage || null;
  } catch { return null; }
}

async function uploadTop4Top(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const origin = 'https://top4top.io';
    const data = new FormData();
    const filename = generateFilename(mimeType);
    const ext = filename.split('.').pop();
    data.append('file_1_', buffer, { filename });
    data.append('submitr', '[ رفع الملفات ]');

    const r = await fetch(origin + '/index.php', { method: 'POST', body: data });
    if (!r.ok) return null;
    const html = await r.text();
    const matches = html.matchAll(/<input readonly="readonly" class="all_boxes" onclick="this.select\(\);" type="text" value="(.+?)" \/>/g);
    const arr = Array.from(matches);
    if (!arr.length) return null;
    return arr.map(v => v[1]).find(v => v.endsWith(ext)) || null;
  } catch { return null; }
}

async function uploadPixhost(buffer, filename = "file.jpg") {
  try {
    const form = new FormData();
    form.append('upload', buffer, filename);
    const { data } = await axios.post('https://pixhost.to/upload', form, {
      headers: form.getHeaders(),
      timeout: 30000
    });
    if (data && data.direct_link) return data.direct_link;
    if (typeof data === 'string') {
      const match = data.match(/https?:\/\/[^\s"']+\.(?:jpg|jpeg|png|gif|webp)/i);
      if (match) return match[0];
    }
    return null;
  } catch { return null; }
}

async function uploadElaina(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('cdnFile', buffer, filename);
    const { data } = await axios.post('https://rahmad-elaina.my.id/upload', form, {
      headers: form.getHeaders(),
      timeout: 30000
    });
    return data?.url || null;
  } catch { return null; }
}

async function uploadImgur(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const form = new FormData();
    form.append('image', buffer.toString('base64'));
    form.append('type', 'base64');
    const res = await axios.post('https://api.imgur.com/3/image', form, {
      headers: {
        ...form.getHeaders(),
        'Authorization': 'Client-ID 546c25a59c58ad7'
      },
      timeout: 30000
    });
    return res?.data?.data?.link || null;
  } catch { return null; }
}

async function uploadUguu(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const formData = new FormData();
    formData.append("files[]", buffer, { filename });
    const response = await fetch("https://uguu.se/upload.php", {
      method: "POST", headers: { 'User-Agent': 'Mozilla/5.0' }, body: formData
    });
    if (!response.ok) return null;
    const json = await response.json();
    return json?.files?.[0]?.url || null;
  } catch { return null; }
}

async function uploadTurbo(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://turbo.ax/files/', form, {
      headers: { ...form.getHeaders(), 'User-Agent': 'Mozilla/5.0' },
      timeout: 30000
    });
    return res?.data?.data?.link?.url || null;
  } catch { return null; }
}

async function uploadFilePost(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://filepost.io/api/upload', form, {
      headers: { ...form.getHeaders(), 'User-Agent': 'Mozilla/5.0' },
      timeout: 30000
    });
    return res?.data?.url || null;
  } catch { return null; }
}

async function uploadPomf2(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('files[]', buffer, filename);
    const res = await fetch('https://pomf2.lain.la/upload.php', {
      method: 'POST', body: form
    });
    const json = await res.json();
    return json?.files?.[0]?.url || null;
  } catch { return null; }
}

async function upload0x0(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://0x0.st', form, {
      headers: { ...form.getHeaders() },
      timeout: 30000
    });
    return res?.data || null;
  } catch { return null; }
}

async function uploadAnonFiles(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://api.anonfiles.com/upload', form, {
      headers: { ...form.getHeaders() },
      timeout: 30000
    });
    return res?.data?.data?.file?.url?.full || null;
  } catch { return null; }
}

async function uploadFreeImage(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://freeimage.host/api/1/upload', form, {
      headers: form.getHeaders(),
      timeout: 30000
    });
    return res?.data?.image?.url || null;
  } catch { return null; }
}

async function uploadTempSh(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://temp.sh/upload', form, {
      headers: { ...form.getHeaders() },
      timeout: 30000
    });
    return res?.data?.url || null;
  } catch { return null; }
}

async function uploadFileIO(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://file.io', form, {
      headers: { ...form.getHeaders(), 'User-Agent': 'Mozilla/5.0' },
      timeout: 30000
    });
    return res?.data?.link || null;
  } catch { return null; }
}

async function uploadQu(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const form = new FormData();
    const filename = generateFilename(mimeType);
    form.append('files[]', buffer, { filename });
    form.append('expiry', '-1');

    const { files } = await axios.post("https://qu.ax/upload.php", form, {
      headers: { ...form.getHeaders(), "referrer": "https://qu.ax/" }
    }).then(a => a.data);

    return files[0]?.url || null;
  } catch { return null; }
}

async function uploadFilebin(buffer, mimeType, generateFilename) {
  try {
    if (!buffer) return null;
    const filename = generateFilename(mimeType);
    const form = new FormData();
    form.append('file', buffer, filename);
    const res = await axios.post('https://filebin.net', form, {
      headers: { ...form.getHeaders() },
      timeout: 30000
    });
    return res?.data?.file?.url || null;
  } catch { return null; }
}

async function ultimateUpload(buffer, mimeType, baseName) {
  const generateFilename = (mime) => {
    const ext = mime.split("/")[1] || "png";
    return `${baseName}.${ext}`;
  };

  const attempts = [
    () => uploadCatbox(buffer, mimeType, generateFilename),
    () => uploadTermai(buffer, mimeType), // 🔥 FIXED: Passed mimeType
    () => uploadElaina(buffer, mimeType, generateFilename),  
    () => uploadPixhost(buffer, `${baseName}.${mimeType.split("/")[1] || "jpg"}`),  
    () => uploadTop4Top(buffer, mimeType, generateFilename),    
    () => uploadLitterBox(buffer, mimeType, generateFilename),
    () => uploadPixeldrain(buffer, mimeType, generateFilename),
    () => uploadGofile(buffer, mimeType, generateFilename),
    () => uploadImgur(buffer, mimeType, generateFilename),
    () => uploadUguu(buffer, mimeType, generateFilename),
    () => uploadTurbo(buffer, mimeType, generateFilename),
    () => uploadFilePost(buffer, mimeType, generateFilename),
    () => uploadPomf2(buffer, mimeType, generateFilename),
    () => upload0x0(buffer, mimeType, generateFilename),
    () => uploadAnonFiles(buffer, mimeType, generateFilename),
    () => uploadFreeImage(buffer, mimeType, generateFilename),
    () => uploadTempSh(buffer, mimeType, generateFilename),
    () => uploadFileIO(buffer, mimeType, generateFilename),
    () => uploadQu(buffer, mimeType, generateFilename),
    () => uploadFilebin(buffer, mimeType, generateFilename)
  ];

  for (const attempt of attempts) {
    try {
      const result = await attempt();
      if (result && typeof result === 'string' && result.startsWith('http')) {
        return result;
      }
    } catch { }
  }
  return null;
}

// =============================================================
// 🔥 STRICTLY HARDENED EXACT UPLOAD ENDPOINT
// =============================================================
app.post("/uploadImg", (req, res) => {
  console.log("📸 Upload request received")

  let responseSent = false

  const sendOnce = (status, body) => {
    if (responseSent || res.headersSent) {
      return
    }
    responseSent = true
    return res.status(status).json(body)
  }

  try {
    const contentType = String(req.headers["content-type"] || "")

    if (!contentType || !contentType.toLowerCase().startsWith("multipart/form-data")) {
      console.log("❌ Invalid content-type:", contentType)
      return sendOnce(400, { message: "Content-Type must be multipart/form-data" })
    }

    let busboy

    try {
      busboy = Busboy({
        headers: req.headers,
        limits: {
          files: 1,
          fileSize: 25 * 1024 * 1024,
          fields: 20,
          parts: 25
        }
      })
    } catch (error) {
      console.error("❌ Busboy initialization error:", error?.message || error)
      return sendOnce(400, { message: "Invalid multipart/form-data request" })
    }

    let fileBuffer = null
    let fileName = "upload.png"
    let fileFound = false
    let mimeType = "image/png"
    let fileTooLarge = false

    busboy.on("file", (fieldname, file, info) => {
      console.log(`📁 File field: ${fieldname}, filename: ${info?.filename || "unknown"}`)

      if (fieldname !== "image") {
        file.resume()
        return
      }

      if (fileFound) {
        file.resume()
        return
      }

      fileFound = true

      fileName = typeof info?.filename === "string" && info.filename.length > 0 ? info.filename : "upload.png"
      mimeType = typeof info?.mimeType === "string" && info.mimeType.length > 0 ? info.mimeType : "image/png"

      const chunks = []

      file.on("limit", () => {
        fileTooLarge = true
        console.warn("⚠️ Upload exceeded 25 MB limit")
      })

      file.on("data", chunk => {
        if (!fileTooLarge) {
          chunks.push(chunk)
        }
      })

      file.on("error", error => {
        console.error("❌ Uploaded file stream error:", error?.message || error)
      })

      file.on("end", () => {
        if (!fileTooLarge) {
          try {
            fileBuffer = Buffer.concat(chunks)
            console.log(`📦 File size: ${fileBuffer.length} bytes`)
          } catch (error) {
            console.error("❌ Buffer creation error:", error?.message || error)
            fileBuffer = null
          }
        }
      })
    })

    busboy.on("filesLimit", () => console.warn("⚠️ Multipart files limit reached"))
    busboy.on("partsLimit", () => console.warn("⚠️ Multipart parts limit reached"))

    busboy.on("error", error => {
      console.error("❌ Busboy error:", error?.message || error)
      sendOnce(400, { message: "File parsing error: " + (error?.message || "Unknown multipart error") })
    })

    busboy.on("finish", async () => {
      console.log("✅ Busboy finished parsing")

      if (responseSent) return

      if (fileTooLarge) return sendOnce(413, { message: "Image is too large. Maximum size is 25 MB." })

      if (!fileFound || !fileBuffer || fileBuffer.length === 0) {
        console.warn("⚠️ No image file found")
        return sendOnce(400, { message: "No image file found. Field name must be 'image'" })
      }

      console.log(`📤 Processing ${fileName} (${fileBuffer.length} bytes)...`)

      try {
        const rawBaseName = fileName.split(/[\\/]/).pop()?.replace(/\.[^/.]+$/, "") || "upload"
        const baseName = rawBaseName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100) || "upload"

        const uploadedUrl = await ultimateUpload(fileBuffer, mimeType, baseName)

        if (uploadedUrl && typeof uploadedUrl === 'string' && /^https?:\/\//i.test(uploadedUrl)) {
          console.log("✅ Upload successful:", uploadedUrl)
          return sendOnce(200, { url: uploadedUrl })
        }

        console.error("❌ All upload services failed")
        return sendOnce(502, { message: "All upload services failed. Please try again later." })
      } catch (error) {
        console.error("❌ Upload processing error:", error?.stack || error?.message || error)
        return sendOnce(500, { message: "Upload failed" })
      }
    })

    req.on("error", error => {
      console.error("❌ Request stream error:", error?.message || error)
      sendOnce(400, { message: "Upload request stream failed" })
    })

    req.pipe(busboy)
  } catch (error) {
    console.error("❌ Upload endpoint error:", error?.stack || error?.message || error)
    return sendOnce(500, { message: "Internal server error" })
  }
});

// =============================================================

app.use(
  (req, res) => {
    res.status(404).json({
      success: false,
      message: "Endpoint not found"
    })
  }
)

export default app
