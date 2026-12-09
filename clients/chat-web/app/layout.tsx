import type { Metadata } from "next";
import { Plus_Jakarta_Sans, Noto_Sans_SC, Outfit } from "next/font/google";
import { cookies, headers } from "next/headers";
import { IntlProvider } from "./intl-provider";
import { Providers } from "./providers";
import { LOCALE_COOKIE, resolveLocale } from "@/i18n/locale";
import { loadMessages } from "@/i18n/messages";
import { THEME_COOKIE, THEME_INIT_SCRIPT, parseThemePreference } from "@/lib/theme";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["500", "700", "800"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

// CJK font: Google serves it as many unicode-range slices; only the latin
// subset is declared and preloading is off so the large slices load on demand.
const notoSansSC = Noto_Sans_SC({
  variable: "--font-noto-sc",
  subsets: ["latin"],
  weight: ["400", "500", "700", "900"],
  preload: false,
});

export const metadata: Metadata = {
  title: "Hilda",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const cookieStore = await cookies();
  const locale = resolveLocale(
    cookieStore.get(LOCALE_COOKIE)?.value,
    (await headers()).get("accept-language"),
  );
  const themePref = parseThemePreference(cookieStore.get(THEME_COOKIE)?.value);
  const explicitTheme = themePref === "light" || themePref === "dark" ? themePref : undefined;
  return (
    <html
      lang={locale}
      data-theme={explicitTheme}
      style={explicitTheme ? { colorScheme: explicitTheme } : undefined}
      suppressHydrationWarning
      className={`${plusJakarta.variable} ${outfit.variable} ${notoSansSC.variable} ${explicitTheme ?? ""} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <IntlProvider locale={locale} messages={loadMessages(locale)}>
          <Providers>{children}</Providers>
        </IntlProvider>
      </body>
    </html>
  );
}
