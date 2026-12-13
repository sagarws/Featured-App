import { Alert, Box, Button, CircularProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { DataObjectOutlined, TerminalOutlined } from '@mui/icons-material'
import toast from 'react-hot-toast'
import type { VpsAccessMode, VpsRelayTarget, VpsStatus, VpsTunnelStatus } from '@shared/types/vps'
import { sshCommand, sshConfigJson } from '@shared/utils/vps'
import SectionCard from '../../components/SectionCard'
import { MONO } from './ui'

const Code = ({ children }: { children: string }) => (
  <Box
    component='pre'
    sx={{ m: 0, p: 2, borderRadius: 2, bgcolor: 'action.hover', fontFamily: MONO, fontSize: 13, lineHeight: 1.6, overflowX: 'auto', userSelect: 'text' }}
  >
    {children}
  </Box>
)

/**
 * SSH Connection Configuration: the JSON object and the ssh command, built
 * from the live server values with JSON.stringify. Never the password.
 */
const SshConfigCard = ({
  endpoint,
  username,
  mode,
  tunnel,
  passwordWeak,
  onModeChange,
  relayTarget,
  appUser,
  systemLogin,
  onRelayTargetChange
}: {
  endpoint: { host: string; port: number } | null
  username: string
  mode: VpsAccessMode
  tunnel: VpsTunnelStatus
  passwordWeak: boolean
  onModeChange: (mode: VpsAccessMode) => void
  relayTarget: VpsRelayTarget
  appUser: string
  systemLogin: VpsStatus['systemLogin']
  onRelayTargetChange: (target: VpsRelayTarget) => void
}) => {
  const system = mode === 'relay' && relayTarget === 'system'
  const json = endpoint ? sshConfigJson(endpoint.host, username, endpoint.port) : null
  const command = endpoint ? sshCommand(endpoint.host, username, endpoint.port) : null

  const copy = async (text: string | null, what: string) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${what} copied`)
    } catch {
      toast.error('Could not copy to the clipboard')
    }
  }

  return (
    <SectionCard icon='tabler-file-text' title='SSH Connection Configuration' subtitle='Paste into another app, or run the command on the other computer.'>
      <Stack spacing={2.5}>
        <ToggleButtonGroup exclusive size='small' value={mode} onChange={(_e, v: VpsAccessMode | null) => v && onModeChange(v)}>
          <ToggleButton value='local'>Local network</ToggleButton>
          <ToggleButton value='vpn'>VPN</ToggleButton>
          <ToggleButton value='relay'>Internet (relay)</ToggleButton>
        </ToggleButtonGroup>

        {mode === 'relay' && (
          <Stack direction='row' spacing={1.5} alignItems='center' flexWrap='wrap' useFlexGap>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Log in as</Typography>
            <ToggleButtonGroup exclusive size='small' value={relayTarget} onChange={(_e, v: VpsRelayTarget | null) => v && onRelayTargetChange(v)}>
              <ToggleButton value='app'>App account ({appUser})</ToggleButton>
              <ToggleButton value='system'>My account{systemLogin.username ? ` (${systemLogin.username})` : ''}</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        )}
        {system && !systemLogin.listening && (
          <Alert severity='error'>
            This computer's own SSH server is not answering on port {systemLogin.port}. On macOS turn on System Settings → General → Sharing → <b>Remote Login</b> and
            allow your account.
          </Alert>
        )}
        {system && (
          <Alert severity='warning'>
            Visitors reach your real account, with all its files, from the internet. The relay still limits connections per address, but the app cannot follow the
            system's SSH log, so there is <b>no automatic ban after wrong passwords</b>. Use SSH keys and refuse passwords for connections through the relay (they arrive
            from 127.0.0.1): see <b>docs/VPS_MANAGER.md → Logging in as your own account</b>.
          </Alert>
        )}
        {mode === 'relay' && (
          <Alert
            severity={tunnel.state === 'online' ? 'success' : tunnel.state === 'error' ? 'error' : 'info'}
            icon={tunnel.state === 'connecting' ? <CircularProgress size={18} /> : undefined}
          >
            {tunnel.state === 'online'
              ? `Reachable from any internet connection through the relay ${tunnel.host ?? ''}.${system ? '' : ' Visitors with 3 wrong passwords are banned for an hour.'}`
              : tunnel.state === 'error'
                ? `The relay is not reachable: ${tunnel.error ?? 'unknown error'}. Retrying automatically.`
                : 'Connecting to the relay…'}
            {tunnel.state === 'online' && tunnel.bannedRecently > 0 && ` ${tunnel.bannedRecently} address(es) banned in the last hour.`}
          </Alert>
        )}
        {mode === 'relay' && !system && passwordWeak && (
          <Alert severity='warning'>
            Your password is weak, and in this mode anyone on the internet can try it. Use <b>Change username / password</b> to set a longer one.
          </Alert>
        )}

        {!endpoint ? (
          mode === 'relay' ? null : (
            <Alert severity='warning'>
              {mode === 'vpn'
                ? 'No VPN address found. Connect Tailscale or WireGuard on this computer and it appears here.'
                : 'This computer has no local network address right now.'}
            </Alert>
          )
        ) : (
          <>
            <Code>{json as string}</Code>
            <Code>{command as string}</Code>
          </>
        )}

        <Stack direction='row' spacing={1.5} flexWrap='wrap' useFlexGap>
          <Button variant='contained' startIcon={<DataObjectOutlined />} disabled={!json} onClick={() => void copy(json, 'SSH configuration')}>
            Copy SSH Configuration
          </Button>
          <Button variant='outlined' startIcon={<TerminalOutlined />} disabled={!command} onClick={() => void copy(command, 'SSH command')}>
            Copy SSH Command
          </Button>
        </Stack>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
          The password is not included. On the first connection, check that the host key shown by ssh matches the one listed here.
        </Typography>
      </Stack>
    </SectionCard>
  )
}

export default SshConfigCard
