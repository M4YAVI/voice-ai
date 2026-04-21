import type { Metadata } from 'next';
import './globals.css';
import { ThemeProvider } from '@/components/app/theme-provider';
import { ThemeToggle } from '@/components/app/theme-toggle';
import { getAppConfig, getStyles } from '@/lib/utils';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const appConfig = await getAppConfig();
  return {
    title: appConfig.pageTitle,
    description: appConfig.pageDescription,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const appConfig = await getAppConfig();
  const styles = getStyles(appConfig);
  const { companyName, logo, logoDark } = appConfig;

  return (
    <html lang="en" suppressHydrationWarning className="scroll-smooth font-sans antialiased h-full">
      <head>
        {styles && <style>{styles}</style>}
      </head>
      <body className="min-h-full flex flex-col overflow-x-hidden" suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <header className="fixed top-0 left-0 z-50 hidden w-full flex-row justify-between p-6 md:flex">

          </header>

          {children}

          <div className="group fixed bottom-0 left-1/2 z-50 mb-2 -translate-x-1/2">
            <ThemeToggle className="translate-y-20 transition-transform delay-150 duration-300 group-hover:translate-y-0" />
          </div>
        </ThemeProvider>
      </body>
    </html>
  );
}
