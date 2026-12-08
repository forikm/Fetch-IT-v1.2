import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ServiceWorkerRegister } from "@/components/fetchit/shared/sw-register";
import { CustomerAppearance } from "@/components/fetchit/shared/customer-appearance";
import { OfflineStatus } from "@/components/fetchit/shared/offline-status";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Fetch-It — Book & Track Deliveries",
  description:
    "Fetch-It customer app: book a delivery in seconds, choose a motor, tricycle or car, watch live GPS tracking, and confirm receipt with digital proof of delivery.",
  keywords: [
    "Fetch-It",
    "logistics",
    "delivery",
    "courier",
    "book delivery",
    "PWA",
    "Next.js",
  ],
  authors: [{ name: "Fetch-It" }],
  applicationName: "Fetch-It",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Fetch-It",
  },
  icons: {
    icon: [
      { url: "/pwa-icon-any-v2-192.png", sizes: "192x192", type: "image/png" },
      { url: "/pwa-icon-any-v2-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/pwa-icon-maskable-v2-192.png", sizes: "192x192", type: "image/png" }],
  },
  openGraph: {
    title: "Fetch-It — Book & Track Deliveries",
    description:
      "Book a delivery in seconds and watch it move live on the map.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#f97316",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* The browser can fire "beforeinstallprompt" before our React app
            finishes loading. Capture it here, as early as possible, so
            the profile menu's Install option never misses it. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__deferredInstallPrompt__=e;window.dispatchEvent(new Event('fetchit:install-ready'));});",
          }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <CustomerAppearance />
        <OfflineStatus />
        {children}
        <Toaster />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
