import path from "path"

process.env.TRAPGAINT_DB = ":memory:"
process.env.TRAPGAINT_MODELS_PATH = path.join(import.meta.dir, "plugin", "fixtures", "models-dev.json")
process.env.TRAPGAINT_DISABLE_MODELS_FETCH = "true"
