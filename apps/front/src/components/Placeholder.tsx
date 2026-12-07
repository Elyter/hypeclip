interface PlaceholderProps {
  readonly children: string
  readonly issue: string
}

/** Zone d'un écran pas encore implémentée, avec la user story qui la livrera. */
export function Placeholder({ children, issue }: PlaceholderProps) {
  return (
    <div className="placeholder">
      <span className="placeholder-issue">{issue}</span> {children}
    </div>
  )
}
