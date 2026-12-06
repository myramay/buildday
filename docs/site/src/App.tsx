import { BuiltOnAtlassian, DisclaimerBar, Footer, Hero, HowItWorks, Nav, WhyItMatters } from "@/components/sections"

export default function App() {
  return (
    <div className="min-h-svh">
      <Nav />
      <main>
        <Hero />
        <HowItWorks />
        <WhyItMatters />
        <BuiltOnAtlassian />
      </main>
      <Footer />
      <DisclaimerBar />
    </div>
  )
}
