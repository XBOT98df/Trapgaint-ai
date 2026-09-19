export const RainbowStyle = () => (
  <style>{`
    @keyframes rainbowText {
      0% { color: #ff3366; }
      20% { color: #ff9933; }
      40% { color: #33cc33; }
      60% { color: #3399ff; }
      80% { color: #9933ff; }
      100% { color: #ff3366; }
    }
    .rainbow-animate {
      animation: rainbowText 3s linear infinite;
    }
  `}</style>
)
