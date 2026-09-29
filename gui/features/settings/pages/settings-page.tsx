import { motion, type Variants } from "motion/react"
import { Check, RotateCcw } from "lucide-react"
import {
  ACCENTS,
  BACKGROUND_KEYS,
  FONT_SIZE_KEYS,
  LOCALE_LABEL,
  THEME_KEYS,
  useSettings,
  type AccentKey,
  type BackgroundKey,
  type FontSizeKey,
  type LocaleKey,
  type Theme,
} from "@/shared/lib/theme"
import { useI18n, type TranslationKey } from "@/shared/lib/i18n"
import { cn } from "@/shared/lib/utils"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { ApiTokensSection } from "@/features/settings/components/api-tokens-section"
import { HotkeysSection } from "@/features/settings/components/hotkeys-section"
import { CloudSyncSection } from "@/features/settings/components/cloud-sync-section"

interface Preset {
  id: string
  labelKey: TranslationKey
  theme: Theme
  accent: AccentKey
  background: BackgroundKey
}

const PRESETS: Preset[] = [
  { id: "v0", labelKey: "presetV0", theme: "dark", accent: "orange", background: "ambient" },
  { id: "glass-blue", labelKey: "presetGlassBlue", theme: "glass", accent: "blue", background: "aurora" },
  { id: "neon-pink", labelKey: "presetNeonPink", theme: "dark", accent: "pink", background: "aurora" },
  { id: "emerald", labelKey: "presetEmerald", theme: "glass", accent: "green", background: "aurora" },
  { id: "paper", labelKey: "presetPaper", theme: "light", accent: "orange", background: "solid" },
  { id: "cyan-glass", labelKey: "presetCyanGlass", theme: "glass", accent: "teal", background: "aurora" },
]

// Сопоставление ключей темы/фона/размера/акцента с ключами перевода.
const THEME_KEY: Record<Theme, TranslationKey> = { dark: "themeDark", light: "themeLight", glass: "themeGlass" }
const BG_KEY: Record<BackgroundKey, TranslationKey> = {
  solid: "bgSolid",
  ambient: "bgAmbient",
  aurora: "bgAurora",
  pulse: "bgPulse",
  grid: "bgGrid",
  orbs: "bgOrbs",
}
const FS_KEY: Record<FontSizeKey, TranslationKey> = { sm: "fsSm", md: "fsMd", lg: "fsLg" }
const ACCENT_KEY: Record<AccentKey, TranslationKey> = {
  orange: "accentOrange",
  amber: "accentAmber",
  blue: "accentBlue",
  teal: "accentTeal",
  green: "accentGreen",
  pink: "accentPink",
  violet: "accentViolet",
}

const container: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.06, delayChildren: 0.02 } },
}
const item: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 320, damping: 26 } },
}

export function SettingsPage() {
  const settings = useSettings()
  const { t } = useI18n()

  const {
    theme,
    accent,
    background,
    fontSize,
    locale,
    trashRetentionDays,
    performanceMode,
    setTheme,
    setAccent,
    setBackground,
    setFontSize,
    setLocale,
    setTrashRetentionDays,
    setPerformanceMode,
    applyPreset,
    reset,
  } = settings

  const activePreset = PRESETS.find(
    (p) => p.theme === theme && p.accent === accent && p.background === background,
  )?.id

  return (
    <div className="ambient-glow flex flex-1 flex-col overflow-hidden">
      <header data-tauri-drag-region className="pt-safe flex min-h-header shrink-0 items-center gap-3 border-b border-border/60 px-4 md:px-6">
        <h1 className="text-base font-bold tracking-tight md:text-lg">{t("settings")}</h1>
        <Button
          variant="ghost"
          size="sm"
          onClick={reset}
          className="press ml-auto text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          {t("reset")}
        </Button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-6">
        <motion.div
          variants={container}
          initial="hidden"
          animate="show"
          className="mx-auto flex w-full max-w-3xl flex-col gap-8"
        >
          <motion.p variants={item} className="text-sm text-muted-foreground">
            {t("appearanceDesc")}
          </motion.p>

          {/* Пресеты */}
          <Section title={t("presets")} variants={item}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {PRESETS.map((p) => (
                <PresetCard
                  key={p.id}
                  preset={p}
                  active={activePreset === p.id}
                  onClick={() =>
                    applyPreset({ theme: p.theme, accent: p.accent, background: p.background })
                  }
                />
              ))}
            </div>
          </Section>

          {/* Тема */}
          <Section title={t("theme")} variants={item}>
            <div className="grid grid-cols-3 gap-3">
              {THEME_KEYS.map((th) => (
                <OptionTile
                  key={th}
                  label={t(THEME_KEY[th])}
                  active={theme === th}
                  onClick={() => setTheme(th)}
                >
                  <ThemeSwatch theme={th} />
                </OptionTile>
              ))}
            </div>
          </Section>

          {/* Акцент */}
          <Section title={t("accent")} variants={item}>
            <div className="flex flex-wrap gap-3">
              {(Object.keys(ACCENTS) as AccentKey[]).map((key) => (
                <button
                  key={key}
                  onClick={() => setAccent(key)}
                  aria-label={t(ACCENT_KEY[key])}
                  aria-pressed={accent === key}
                  className={cn(
                    "press relative flex h-11 w-11 items-center justify-center rounded-full ring-2 ring-offset-2 ring-offset-background transition-all",
                    accent === key ? "ring-foreground" : "ring-transparent hover:ring-border",
                  )}
                  style={{ backgroundColor: ACCENTS[key].primary }}
                >
                  {accent === key && (
                    <motion.span
                      layoutId="accent-check"
                      className="flex h-full w-full items-center justify-center"
                    >
                      <Check className="h-5 w-5" style={{ color: ACCENTS[key].foreground }} strokeWidth={3} />
                    </motion.span>
                  )}
                </button>
              ))}
            </div>
          </Section>

          {/* Фон */}
          <Section title={t("background")} variants={item}>
            <div className="grid grid-cols-3 gap-3">
              {BACKGROUND_KEYS.map((bg) => (
                <OptionTile
                  key={bg}
                  label={t(BG_KEY[bg])}
                  active={background === bg}
                  onClick={() => setBackground(bg)}
                >
                  <BackgroundSwatch bg={bg} />
                </OptionTile>
              ))}
            </div>
          </Section>

          {/* Размер шрифта */}
          <Section title={t("fontSize")} variants={item}>
            <div className="grid grid-cols-3 gap-3">
              {FONT_SIZE_KEYS.map((fs) => (
                <OptionTile
                  key={fs}
                  label={t(FS_KEY[fs])}
                  active={fontSize === fs}
                  onClick={() => setFontSize(fs)}
                >
                  <span
                    className="font-serif italic leading-none"
                    style={{ fontSize: fs === "sm" ? 18 : fs === "md" ? 24 : 30 }}
                  >
                    Aa
                  </span>
                </OptionTile>
              ))}
            </div>
          </Section>

          {/* Режим производительности */}
          <Section title={t("performanceMode")} variants={item}>
            <button
              onClick={() => setPerformanceMode(!performanceMode)}
              aria-pressed={performanceMode}
              className={cn(
                "press flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors",
                performanceMode
                  ? "border-primary/60 bg-primary/[0.06]"
                  : "border-border hover:bg-accent/40",
              )}
            >
              <span
                className={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
                  performanceMode
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border",
                )}
              >
                {performanceMode && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t("performanceMode")}</span>
                <span className="block text-xs text-muted-foreground">
                  {t("performanceModeDesc")}
                </span>
              </span>
            </button>
          </Section>

          {/* Язык */}
          <Section title={t("language")} variants={item}>
            <div className="grid grid-cols-3 gap-3">
              {(Object.keys(LOCALE_LABEL) as LocaleKey[]).map((lc) => (
                <OptionTile
                  key={lc}
                  label={LOCALE_LABEL[lc]}
                  active={locale === lc}
                  onClick={() => setLocale(lc)}
                >
                  <span className="font-mono text-sm uppercase tracking-widest">{lc}</span>
                </OptionTile>
              ))}
            </div>
          </Section>

          {/* Корзина */}
          <Section title={t("trash")} variants={item}>
            <div className="card-elevated flex flex-col gap-2 rounded-xl border border-border p-4">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("settingsTrashDesc")}
              </label>
              <Input
                type="number"
                min={1}
                max={365}
                value={trashRetentionDays}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10)
                  if (!Number.isNaN(v)) setTrashRetentionDays(v)
                }}
                className="h-9 w-28"
              />
              <p className="text-xs text-muted-foreground">
                {t("trashAutoPurge").replace("{days}", String(trashRetentionDays))}
              </p>
            </div>
          </Section>

          {/* Предпросмотр */}
          <Section title={t("preview")} variants={item}>
            <div className="card-elevated flex flex-col gap-3 rounded-xl border border-border p-4">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                <span className="text-sm font-medium">{t("sampleTask")}</span>
              </div>
              <p className="text-sm text-muted-foreground">{t("sampleDesc")}</p>
              <div className="flex gap-2">
                <Button size="sm">{t("primaryButton")}</Button>
                <Button size="sm" variant="outline">
                  {t("primaryButton")}
                </Button>
              </div>
            </div>
          </Section>

          {/* Горячие клавиши */}
          <Section title={t("hotkeys")} variants={item}>
            <p className="-mt-1 text-sm text-muted-foreground">{t("hotkeysDesc")}</p>
            <HotkeysSection />
          </Section>

          {/* Облачная синхронизация */}
          <CloudSyncSection />

          {/* API для ИИ-агентов */}
          <ApiTokensSection />
        </motion.div>
      </div>
    </div>
  )
}

function Section({
  title,
  children,
  variants,
}: {
  title: string
  children: React.ReactNode
  variants: Variants
}) {
  return (
    <motion.section variants={variants} className="flex flex-col gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h2>
      {children}
    </motion.section>
  )
}

function OptionTile({
  label,
  active,
  onClick,
  children,
}: {
  label: string
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <motion.button
      whileTap={{ scale: 0.96 }}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "relative flex h-24 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border text-sm transition-colors",
        active
          ? "border-primary bg-primary/10 text-foreground"
          : "border-border bg-surface text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      <span className="font-medium">{label}</span>
      {active && (
        <motion.span
          layoutId={`tile-${label}`}
          className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <Check className="h-3 w-3" strokeWidth={3} />
        </motion.span>
      )}
    </motion.button>
  )
}

function ThemeSwatch({ theme }: { theme: Theme }) {
  const bg =
    theme === "light"
      ? "oklch(0.985 0.004 80)"
      : theme === "glass"
        ? "oklch(0.3 0.04 265 / 55%)"
        : "oklch(0.13 0.005 60)"
  const fg = theme === "light" ? "oklch(0.17 0.008 60)" : "oklch(0.985 0 0)"
  return (
    <span
      className="flex h-9 w-14 items-center justify-center rounded-md border border-border"
      style={{
        backgroundColor: bg,
        backdropFilter: theme === "glass" ? "blur(4px)" : undefined,
      }}
    >
      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: fg }} />
    </span>
  )
}

function BackgroundSwatch({ bg }: { bg: BackgroundKey }) {
  if (bg === "solid") {
    return <span className="h-9 w-14 rounded-md border border-border bg-background" />
  }
  if (bg === "ambient") {
    return (
      <span
        className="h-9 w-14 rounded-md border border-border"
        style={{
          background:
            "radial-gradient(ellipse at 30% -20%, color-mix(in oklch, var(--accent-color) 40%, transparent), transparent 70%), var(--background)",
        }}
      />
    )
  }
  if (bg === "pulse") {
    return (
      <motion.span
        className="h-9 w-14 rounded-md border border-border"
        animate={{ opacity: [0.45, 1, 0.45] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        style={{
          background:
            "radial-gradient(ellipse at 25% 0%, color-mix(in oklch, var(--accent-color) 50%, transparent), transparent 70%), var(--background)",
        }}
      />
    )
  }
  if (bg === "grid") {
    return (
      <span
        className="h-9 w-14 rounded-md border border-border"
        style={{
          background:
            "radial-gradient(ellipse at 50% -20%, color-mix(in oklch, var(--accent-color) 30%, transparent), transparent 60%), radial-gradient(color-mix(in oklch, var(--foreground) 30%, transparent) 1px, transparent 1.5px), var(--background)",
          backgroundSize: "100% 100%, 7px 7px, 100% 100%",
        }}
      />
    )
  }
  if (bg === "orbs") {
    return (
      <motion.span
        className="h-9 w-14 rounded-md border border-border"
        animate={{ backgroundPosition: ["20% 30%, 80% 70%", "70% 60%, 30% 30%", "20% 30%, 80% 70%"] }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
        style={{
          backgroundImage:
            "radial-gradient(closest-side circle, color-mix(in oklch, var(--accent-color) 60%, transparent), transparent), radial-gradient(closest-side circle, color-mix(in oklch, var(--accent-color) 40%, transparent), transparent)",
          backgroundSize: "50% 80%, 45% 70%",
          backgroundRepeat: "no-repeat",
          backgroundColor: "var(--background)",
        }}
      />
    )
  }
  return (
    <motion.span
      className="h-9 w-14 rounded-md border border-border"
      animate={{ backgroundPosition: ["0% 0%", "100% 100%", "0% 0%"] }}
      transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
      style={{
        backgroundImage:
          "radial-gradient(40% 60% at 20% 20%, color-mix(in oklch, var(--accent-color) 55%, transparent), transparent 70%), radial-gradient(50% 60% at 80% 80%, color-mix(in oklch, var(--accent-color) 30%, transparent), transparent 70%)",
        backgroundSize: "200% 200%",
      }}
    />
  )
}

function PresetCard({
  preset,
  active,
  onClick,
}: {
  preset: Preset
  active: boolean
  onClick: () => void
}) {
  const { t } = useI18n()
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      whileHover={{ y: -2 }}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "relative flex flex-col gap-2 overflow-hidden rounded-xl border p-3 text-left transition-colors",
        active ? "border-primary" : "border-border hover:border-primary/40",
      )}
    >
      <span
        className="h-12 w-full rounded-lg border border-border"
        style={{
          background:
            preset.theme === "light"
              ? `linear-gradient(135deg, oklch(0.985 0.004 80), color-mix(in oklch, ${ACCENTS[preset.accent].primary} 25%, oklch(0.985 0.004 80)))`
              : `linear-gradient(135deg, oklch(0.16 0.02 265), color-mix(in oklch, ${ACCENTS[preset.accent].primary} 45%, transparent))`,
        }}
      />
      <span className="text-xs font-medium">{t(preset.labelKey)}</span>
      {active && (
        <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      )}
    </motion.button>
  )
}
