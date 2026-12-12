import { useState } from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, Paper, Stack, Switch, Tooltip, Typography } from '@mui/material'
import { LinkOffOutlined, PhoneAndroidOutlined, QrCode2Outlined } from '@mui/icons-material'
import type { TerminalStatus } from '@shared/types/terminal'
import IconTile from '../components/IconTile'
import { ago, useCountdown, useTerminalStatus } from './hooks'

const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

const AGENT_LABEL: Record<TerminalStatus['agent']['state'], string> = { online: 'Running', offline: 'Not running', missing: 'Not installed' }

const relayText = (relay: TerminalStatus['relay']): string =>
  relay.state === 'online'
    ? 'Phones can reach this computer from any network.'
    : relay.state === 'connecting'
      ? 'Connecting to the remote server…'
      : relay.state === 'error'
        ? `Remote server unreachable${relay.error ? ` (${relay.error})` : ''}. Phones cannot connect until it is back.`
        : 'Not connected to the remote server.'

/** The one-time QR code and code a phone uses to pair. */
const PairDialog = ({ status, onClose }: { status: TerminalStatus; onClose: () => void }) => {
  const pairing = status.pairing
  const left = useCountdown(pairing?.expiresAt ?? null)
  return (
    <Dialog open onClose={onClose} maxWidth='xs' fullWidth>
      <DialogTitle>Pair a phone</DialogTitle>
      <DialogContent>
        {pairing && left > 0 ? (
          <Stack spacing={2} alignItems='center'>
            <Typography color='text.secondary' sx={{ fontSize: 13.5, textAlign: 'center' }}>
              In the mobile app: <b>Remote Terminal → Add computer → Scan QR code</b>. Or type the ID and code.
            </Typography>
            <Box component='img' src={pairing.qr} alt='Pairing QR code' sx={{ width: 240, height: 240, borderRadius: 2, bgcolor: '#fff' }} />
            <Stack direction='row' spacing={4}>
              <Box textAlign='center'>
                <Typography color='text.secondary' sx={{ fontSize: 12 }}>Computer ID</Typography>
                <Typography sx={{ fontFamily: mono, fontSize: 20, fontWeight: 700, letterSpacing: 2 }}>{status.deviceId}</Typography>
              </Box>
              <Box textAlign='center'>
                <Typography color='text.secondary' sx={{ fontSize: 12 }}>Pairing code</Typography>
                <Typography sx={{ fontFamily: mono, fontSize: 20, fontWeight: 700, letterSpacing: 2 }}>{pairing.code}</Typography>
              </Box>
            </Stack>
            <Typography color='text.secondary' sx={{ fontSize: 12.5 }}>
              Works once · expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
            </Typography>
            <Typography color='text.secondary' sx={{ fontSize: 11.5, fontFamily: mono }}>Key {status.fingerprint}</Typography>
          </Stack>
        ) : (
          <Alert severity='info'>The code was used or expired. Close this and show a new one.</Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{pairing && left > 0 ? 'Cancel' : 'Close'}</Button>
      </DialogActions>
    </Dialog>
  )
}

/** Sidebar → Remote Terminal. */
const RemoteTerminalPage = () => {
  const api = window.printAgent.terminal
  const [status, run] = useTerminalStatus()
  const [pairOpen, setPairOpen] = useState(false)

  if (!status) {
    return (
      <Stack alignItems='center' sx={{ py: 10 }}>
        <CircularProgress size={28} />
      </Stack>
    )
  }

  const { agent, relay, install } = status
  const connected = new Set(status.connections.map(c => c.phoneId))

  const openPairing = async () => {
    if (await run(api.startPairing())) setPairOpen(true)
  }
  const closePairing = () => {
    setPairOpen(false)
    void run(api.cancelPairing())
  }

  return (
    <Stack spacing={4} sx={{ maxWidth: 1200, mx: 'auto' }}>
      <Box>
        <Typography variant='h4' sx={{ fontSize: 24, fontWeight: 700 }}>
          Remote Terminal
        </Typography>
        <Typography color='text.secondary' sx={{ fontSize: 14, mt: 0.5 }}>
          Use this computer’s terminals and Claude Code from your phone, from any network. End-to-end encrypted: the remote server only passes data it cannot read.
        </Typography>
      </Box>

      {agent.state !== 'online' && (install.state === 'installing' || install.state === 'starting') && (
        <Alert severity='info' icon={<CircularProgress size={18} />}>
          {install.state === 'installing' ? 'Installing the terminal agent on this computer…' : 'Starting the terminal agent…'}
        </Alert>
      )}

      {agent.state !== 'online' && install.state !== 'installing' && install.state !== 'starting' && (
        <Alert
          severity={install.state === 'error' ? 'error' : 'warning'}
          action={
            status.enabled && install.bundledVersion ? (
              <Button color='inherit' size='small' onClick={() => void run(api.installAgent())}>
                {install.state === 'error' ? 'Try again' : 'Install & start'}
              </Button>
            ) : undefined
          }
        >
          <b>The Remote Terminal agent is {agent.state === 'missing' ? 'not installed' : 'not running'}.</b>{' '}
          {status.enabled
            ? install.bundledVersion
              ? 'Featured App installs and starts it for you: nothing else is needed on this computer.'
              : 'Open the IDE with the Remote Terminal extension, or run npm run agent -- start in the remote-terminal folder.'
            : 'Turn on “Allow phones”: Featured App then installs and starts it on this computer.'}
          {install.message ? <Box sx={{ mt: 0.5, fontSize: 12.5, opacity: 0.85 }}>{install.message}</Box> : agent.message && status.enabled && !install.bundledVersion ? <Box sx={{ mt: 0.5, fontSize: 12.5, opacity: 0.8 }}>{agent.message}</Box> : null}
        </Alert>
      )}

      {agent.state === 'online' && !agent.remoteEnabled && (
        <Alert
          severity='error'
          action={
            <Button color='inherit' size='small' onClick={() => void run(api.enableAgentRemote())}>
              Turn back on
            </Button>
          }
        >
          Remote access was turned off (from a phone or the IDE). Phones are refused until you turn it back on here.
        </Alert>
      )}

      <Grid container spacing={4}>
        <Grid size={{ xs: 12, md: 6 }}>
          <Paper variant='outlined' sx={{ p: 4, borderRadius: 3, height: '100%' }}>
            <Stack direction='row' spacing={2.5} alignItems='flex-start' sx={{ mb: 3 }}>
              <IconTile icon='tabler-device-desktop' />
              <Box sx={{ flex: 1, minWidth: 0, pt: 0.5 }}>
                <Typography variant='h6' sx={{ fontSize: 16, fontWeight: 600 }}>
                  This computer
                </Typography>
                <Typography variant='body2' color='text.secondary' sx={{ fontSize: 12.5 }}>
                  {status.deviceName}
                </Typography>
              </Box>
              <Switch checked={status.enabled} onChange={(_e, on) => void run(api.setEnabled(on))} inputProps={{ 'aria-label': 'Allow phones' }} />
            </Stack>

            <Stack spacing={1.5}>
              <Stack direction='row' justifyContent='space-between' alignItems='center'>
                <Typography sx={{ fontSize: 13.5 }}>Allow phones</Typography>
                <Chip size='small' variant='tonal' color={status.enabled ? 'success' : 'default'} label={status.enabled ? 'On' : 'Off'} />
              </Stack>
              <Stack direction='row' justifyContent='space-between' alignItems='center'>
                <Typography sx={{ fontSize: 13.5 }}>Computer ID</Typography>
                <Typography sx={{ fontFamily: mono, fontWeight: 700, letterSpacing: 2 }}>{status.deviceId}</Typography>
              </Stack>
              <Stack direction='row' justifyContent='space-between' alignItems='center'>
                <Typography sx={{ fontSize: 13.5 }}>Terminal agent</Typography>
                <Chip
                  size='small'
                  variant='tonal'
                  color={agent.state === 'online' ? 'success' : 'warning'}
                  label={agent.state === 'online' ? `${AGENT_LABEL.online} · ${agent.sessions} terminal${agent.sessions === 1 ? '' : 's'}` : AGENT_LABEL[agent.state]}
                />
              </Stack>
              <Stack direction='row' justifyContent='space-between' alignItems='center'>
                <Typography sx={{ fontSize: 13.5 }}>Remote server</Typography>
                <Chip size='small' variant='tonal' color={relay.state === 'online' ? 'success' : relay.state === 'error' ? 'error' : 'default'} label={relay.state === 'online' ? 'Online' : relay.state} />
              </Stack>
              <Typography color='text.secondary' sx={{ fontSize: 12.5 }}>
                {status.enabled ? relayText(relay) : 'Phones cannot connect or pair while this is off.'}
              </Typography>
            </Stack>

            <Button variant='contained' startIcon={<QrCode2Outlined />} sx={{ mt: 3 }} disabled={!status.enabled} onClick={() => void openPairing()}>
              Pair a phone
            </Button>
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Paper variant='outlined' sx={{ p: 4, borderRadius: 3, height: '100%' }}>
            <Stack direction='row' spacing={2.5} alignItems='flex-start' sx={{ mb: 3 }}>
              <IconTile icon='tabler-wifi' tone='info' />
              <Box sx={{ flex: 1, minWidth: 0, pt: 0.5 }}>
                <Typography variant='h6' sx={{ fontSize: 16, fontWeight: 600 }}>
                  Paired phones
                </Typography>
                <Typography variant='body2' color='text.secondary' sx={{ fontSize: 12.5 }}>
                  Only these phones can connect. Remove one you lost: it is refused at once.
                </Typography>
              </Box>
            </Stack>
            {status.phones.length === 0 ? (
              <Typography color='text.secondary' sx={{ fontSize: 13.5 }}>
                No phones yet. Use “Pair a phone”.
              </Typography>
            ) : (
              <Stack spacing={1.5}>
                {status.phones.map(phone => {
                  const live = connected.has(phone.id)
                  return (
                    <Stack key={phone.id} direction='row' spacing={2} alignItems='center' sx={{ p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
                      <PhoneAndroidOutlined color={live ? 'success' : 'disabled'} />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontSize: 14, fontWeight: 600 }} noWrap>
                          {phone.name}
                        </Typography>
                        <Typography color='text.secondary' sx={{ fontSize: 12 }} noWrap>
                          {[phone.os, `ID ${phone.id}`, live ? 'connected now' : `last seen ${ago(phone.lastSeenAt)}`].filter(Boolean).join(' · ')}
                        </Typography>
                      </Box>
                      {live && (
                        <Tooltip title='Disconnect now'>
                          <IconButton size='small' onClick={() => void run(api.disconnectPhone(phone.id))}>
                            <LinkOffOutlined fontSize='small' />
                          </IconButton>
                        </Tooltip>
                      )}
                      <Button size='small' color='error' onClick={() => void run(api.removePhone(phone.id))}>
                        Remove
                      </Button>
                    </Stack>
                  )
                })}
              </Stack>
            )}
          </Paper>
        </Grid>

        <Grid size={12}>
          <Paper variant='outlined' sx={{ p: 4, borderRadius: 3 }}>
            <Typography variant='h6' sx={{ fontSize: 16, fontWeight: 600, mb: 1.5 }}>
              How it works
            </Typography>
            <Stack component='ol' spacing={0.75} sx={{ m: 0, pl: 2.5, fontSize: 13.5, color: 'text.secondary' }}>
              <li>Start a terminal in your IDE with “Remote Terminal: New Shared Terminal” (or create one from the phone).</li>
              <li>Pair your phone once with “Pair a phone”: scan the QR code in the mobile app’s Remote Terminal screen.</li>
              <li>On the phone, open the computer, then the terminal. Typing on either side shows on both.</li>
              <li>Leaving the app or losing signal does not stop anything: the terminal keeps running here.</li>
            </Stack>
          </Paper>
        </Grid>
      </Grid>

      {pairOpen && <PairDialog status={status} onClose={closePairing} />}
    </Stack>
  )
}

export default RemoteTerminalPage
