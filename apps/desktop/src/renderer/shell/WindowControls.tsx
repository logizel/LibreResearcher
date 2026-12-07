import { Button, Tooltip } from '@libre/ui'
import { ArrowLeft, ArrowRight, PanelLeft } from 'lucide-react'
import { useNavigate } from 'react-router'
import { mod } from './useShortcuts'

/** The sidebar toggle and back and forward, at the top left as in Orca. */
export function WindowControls({ toggleSidebar }: { toggleSidebar: () => void }) {
  const navigate = useNavigate()
  return (
    <>
      <Tooltip content="Toggle sidebar" shortcut={`${mod}B`}>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Toggle sidebar"
          onClick={toggleSidebar}
        >
          <PanelLeft />
        </Button>
      </Tooltip>
      <Tooltip content="Back">
        <Button variant="ghost-muted" size="icon-sm" aria-label="Back" onClick={() => navigate(-1)}>
          <ArrowLeft />
        </Button>
      </Tooltip>
      <Tooltip content="Forward">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Forward"
          onClick={() => navigate(1)}
        >
          <ArrowRight />
        </Button>
      </Tooltip>
    </>
  )
}
