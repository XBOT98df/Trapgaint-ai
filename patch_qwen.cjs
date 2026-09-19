const fs = require('fs');
const path = require('path');
const file = path.join(process.env.HOME, '.config/trapgaint/trapgaint.jsonc');
let json = JSON.parse(fs.readFileSync(file, 'utf8'));

if (json.provider && json.provider.qwen) {
    json.provider.qwen.api = "https://api.xkiro.com/v1";
    if (!json.provider.qwen.options) json.provider.qwen.options = {};
    json.provider.qwen.options.apiKey = "sk-xt-d0a81a3a68d276f0af712edb871c5fa432bc6d170f7206f8";
    json.provider.qwen.options.baseURL = "https://api.xkiro.com/v1";
    
    // The user's script mentions "qwen/qwen3.8-max:free". 
    // We update the model key to match what the API expects.
    if (json.provider.qwen.models["qwen3.8-max"]) {
        const oldConfig = json.provider.qwen.models["qwen3.8-max"];
        json.provider.qwen.models["qwen/qwen3.8-max:free"] = oldConfig;
        delete json.provider.qwen.models["qwen3.8-max"];
    }
}

fs.writeFileSync(file, JSON.stringify(json, null, 2));
console.log("Qwen provider updated.");
