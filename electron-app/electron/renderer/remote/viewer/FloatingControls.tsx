import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Box, ButtonBase, Paper, Typography } from '@mui/material'
import { CloseRounded, TuneRounded } from '@mui/icons-material'

/*
 * The viewer's controls: one round button over the remote screen that can be
 * dragged anywhere and settles on the nearest side; a click opens the panel
 * next to it. Idle, the button is as see-through as Remote Desktop → Settings
 * → Control button says; pointed at, dragged or open it is solid.
 *
 * Mouse presses here never take the keyboard focus from the remote screen.
 */

const SIZE = 44
const MARGIN = 8
/** Pointer travel (px) that makes a press a drag instead of a click. */
const DRAG_THRESHOLD = 5
const STORAGE_KEY = 'remote-viewer-controls'

/** `y`: 0 = top, 1 = bottom of the window, so it stays inside at every window size. */
interface Placement {
  side: 'left' | 'right'
  y: number
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

const loadPlacement = (): Placement => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Placement> | null
    if (raw && typeof raw.y === 'number' && Number.isFinite(raw.y)) return { side: raw.side === 'left' ? 'left' : 'right', y: clamp(raw.y, 0, 1) }
  } catch {
    // unreadable: use the default place
  }
  return { side: 'right', y: 0.4 }
}

const savePlacement = (placement: Placement): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(placement))
  } catch {
    // not remembered; it still works for this session
  }
}

const keepRemoteFocus = (e: ReactMouseEvent) => e.preventDefault()

export const ControlRow = ({ icon, label, value, active, disabled, danger, onClick }: { icon: ReactNode; label: string; value?: string | undefined; active?: boolean; disabled?: boolean; danger?: boolean; onClick: (e: ReactMouseEvent<HTMLElement>) => void }) => (
  <ButtonBase
    aria-label={label}
    disabled={!!disabled}
    onClick={onClick}
    sx={{
      width: '100%',
      flexShrink: 0,
      justifyContent: 'flex-start',
      gap: 1.25,
      px: 1.25,
      py: 0.9,
      borderRadius: 1.5,
      textAlign: 'left',
      color: danger ? '#fff' : active ? 'primary.main' : 'inherit',
      bgcolor: danger ? 'error.main' : 'transparent',
      '&:hover': { bgcolor: danger ? 'error.dark' : 'rgba(255,255,255,.08)' },
      '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' },
      '&.Mui-disabled': { opacity: 0.4 }
    }}
  >
    {icon}
    <Typography component='span' noWrap sx={{ flex: 1, fontSize: 13, fontWeight: danger ? 600 : 400 }}>
      {label}
    </Typography>
    {value && (
      <Typography component='span' noWrap sx={{ fontSize: 12, maxWidth: 100, opacity: 0.6 }}>
        {value}
      </Typography>
    )}
  </ButtonBase>
)

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Idle opacity of the button, percent. */
  opacity: number
  /** Connection colour (theme palette path). */
  statusColor: string
  /** Shown under the button, and keeps it solid: time running out. */
  alert: string | null
  children: ReactNode
}

const FloatingControls = ({ open, onOpenChange, opacity, statusColor, alert, children }: Props) => {
  const [placement, setPlacement] = useState(loadPlacement)
  const [dragging, setDragging] = useState<{ left: number; top: number } | null>(null)
  const press = useRef<{ x: number; y: number; offsetX: number; offsetY: number; moved: boolean } | null>(null)
  const ignoreClick = useRef(false)

  const positionFor = (e: ReactPointerEvent, offsetX: number, offsetY: number) => ({
    left: clamp(e.clientX - offsetX, MARGIN, window.innerWidth - SIZE - MARGIN),
    top: clamp(e.clientY - offsetY, MARGIN, window.innerHeight - SIZE - MARGIN)
  })

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    ignoreClick.current = false
    if (e.button !== 0) return
    const box = e.currentTarget.getBoundingClientRect()
    press.current = { x: e.clientX, y: e.clientY, offsetX: e.clientX - box.left, offsetY: e.clientY - box.top, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current
    if (!p) return
    if (!p.moved) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_THRESHOLD) return
      p.moved = true
      onOpenChange(false)
    }
    setDragging(positionFor(e, p.offsetX, p.offsetY))
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current
    press.current = null
    if (!p?.moved) return
    ignoreClick.current = true
    const { left, top } = positionFor(e, p.offsetX, p.offsetY)
    const next: Placement = {
      side: left + SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right',
      y: clamp((top - MARGIN) / Math.max(1, window.innerHeight - SIZE - 2 * MARGIN), 0, 1)
    }
    setDragging(null)
    setPlacement(next)
    savePlacement(next)
  }

  const onPointerCancel = () => {
    press.current = null
    setDragging(null)
  }

  const onClick = () => {
    // The click that ends a drag.
    if (ignoreClick.current) {
      ignoreClick.current = false
      return
    }
    onOpenChange(!open)
  }

  const { side, y } = placement
  const solid = open || !!dragging || !!alert

  return (
    <>
      <Box
        onMouseDown={keepRemoteFocus}
        sx={{ position: 'absolute', zIndex: 11, width: SIZE, height: SIZE }}
        style={dragging ?? { [side]: MARGIN, top: `calc(${MARGIN}px + (100% - ${SIZE + 2 * MARGIN}px) * ${y})` }}
      >
        <ButtonBase
          aria-label='Session controls'
          aria-expanded={open}
          title={open ? 'Close controls' : 'Controls (drag to move)'}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onClick={onClick}
          style={{ opacity: solid ? 1 : opacity / 100 }}
          sx={{
            width: SIZE,
            height: SIZE,
            borderRadius: '50%',
            color: '#fff',
            bgcolor: '#161820',
            border: '1px solid rgba(255,255,255,.35)',
            boxShadow: '0 2px 10px rgba(0,0,0,.45)',
            touchAction: 'none',
            cursor: dragging ? 'grabbing' : 'pointer',
            transition: 'opacity .15s',
            '&:hover, &.Mui-focusVisible': { opacity: '1 !important' },
            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' }
          }}
        >
          {open ? <CloseRounded fontSize='small' /> : <TuneRounded fontSize='small' />}
          <Box sx={{ position: 'absolute', top: 1, right: 1, width: 10, height: 10, borderRadius: '50%', bgcolor: statusColor, border: '2px solid #161820' }} />
        </ButtonBase>
        {alert && !open && (
          <Box sx={{ position: 'absolute', [y > 0.5 ? 'bottom' : 'top']: SIZE + 4, [side]: 0, px: 0.75, py: 0.25, borderRadius: 1, bgcolor: 'warning.main', color: '#000', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
            {alert}
          </Box>
        )}
      </Box>

      {open && (
        <Paper
          elevation={8}
          onMouseDown={keepRemoteFocus}
          // top y% and shifted up by y% of its own height: always inside the window.
          style={{ [side]: SIZE + 2 * MARGIN, top: `calc(${MARGIN}px + (100% - ${2 * MARGIN}px) * ${y})`, transform: `translateY(-${y * 100}%)` }}
          sx={{ position: 'absolute', zIndex: 10, width: 250, maxHeight: `calc(100% - ${2 * MARGIN}px)`, overflowY: 'auto', display: 'flex', flexDirection: 'column', p: 1, borderRadius: 2.5, color: '#fff', bgcolor: 'rgba(22,24,32,.97)', backgroundImage: 'none', border: '1px solid rgba(255,255,255,.1)' }}
        >
          {children}
        </Paper>
      )}
    </>
  )
}

export default FloatingControls
