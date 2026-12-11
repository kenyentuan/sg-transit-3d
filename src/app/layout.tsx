import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SG Transit 3D — Live Singapore Bus & MRT Maquette",
  description:
    "Minimalist 3D real-time Singapore transit tracker displaying MRT/LRT viaducts and tunnels alongside road-snapped live buses.",
};

const themeInitScript = `
(function() {
  try {
    var mode = localStorage.getItem("sg-transit-3d-theme");
    if (mode === "light") {
      document.documentElement.classList.remove("dark");
    } else {
      document.documentElement.classList.add("dark");
    }
  } catch (e) {
    document.documentElement.classList.add("dark");
  }
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${jakarta.variable} ${jetbrains.variable} dark`}
      suppressHydrationWarning
    >
      <body className="antialiased selection:bg-sky-500/30">
        <Script id="sg-transit-3d-theme-init" strategy="beforeInteractive">
          {themeInitScript}
        </Script>
        {children}
      </body>
    </html>
  );
}
