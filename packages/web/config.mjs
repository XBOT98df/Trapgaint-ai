const stage = process.env.SST_STAGE || "dev"

export default {
  url: stage === "production" ? "https://trapgaint.studio" : `https://${stage}.trapgaint.studio`,
  console: stage === "production" ? "https://trapgaint.studio/auth" : `https://${stage}.trapgaint.studio/auth`,
  email: "help@anoma.ly",
  socialCard: "https://social-cards.sst.dev",
  github: "https://github.com/XBOT98df/Trapgaint-ai",
  discord: "https://trapgaint.studio/discord",
  headerLinks: [
    { name: "app.header.home", url: "/" },
    { name: "app.header.docs", url: "/docs/" },
  ],
}
