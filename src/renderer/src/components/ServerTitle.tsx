/**
 * Titre du serveur. Un nom de la forme « Préfixe: Titre » s'affiche sur deux niveaux :
 * « STAR WARS » en petit au-dessus de « THE DARK REPUBLIC ».
 */
export function ServerTitle({ name, className }: { name: string; className: string }) {
  const separator = name.indexOf(':')
  const kicker = separator > 0 ? name.slice(0, separator).trim() : ''
  const title = separator > 0 ? name.slice(separator + 1).trim() : name
  if (!kicker || !title) return <h1 className={className}>{name}</h1>

  return (
    <h1 className={`${className} title-split`} aria-label={name}>
      <span className="title-kicker" aria-hidden="true">
        {kicker}
      </span>
      <span className="title-main" aria-hidden="true">
        {title}
      </span>
    </h1>
  )
}
