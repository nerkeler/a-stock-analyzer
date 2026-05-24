import { createContext, useContext, ReactNode } from 'react'

interface ThemeContextType {
  darkMode: boolean
  setDarkMode: (v: boolean) => void
}

const ThemeContext = createContext<ThemeContextType>({
  darkMode: false,
  setDarkMode: () => {},
})

export function ThemeProvider({ children, darkMode, setDarkMode }: {
  children: ReactNode
  darkMode: boolean
  setDarkMode: (v: boolean) => void
}) {
  return (
    <ThemeContext.Provider value={{ darkMode, setDarkMode }}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
