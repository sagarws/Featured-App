import Clipboard from '@react-native-clipboard/clipboard';
import React, { useLayoutEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type { ScreenProps } from '../../../navigation/types';
import { describeError, ssh } from '../../../services/ssh';
import { Banner, Button, Segmented, TextField } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { newId } from '../../../shared/utils/id';
import { font, radius, spacing, useStyles, type Theme } from '../../../theme';
import { testConnection } from '../service';
import { secretIds, useConnections, type Connection } from '../store';

type AuthChoice = 'password' | 'key' | 'generate';

export function ConnectionEditScreen({ navigation, route }: ScreenProps<'ConnectionEdit'>) {
  const s = useStyles(makeStyles);
  const [id] = useState(() => route.params?.id ?? newId('c'));
  // By the form's id, not the route: a new connection is saved by Test before Save.
  const existing = useConnections(st => st.connections.find(c => c.id === id));
  const [isNew] = useState(() => !route.params?.id);
  const [name, setName] = useState(existing?.name ?? '');
  const [host, setHost] = useState(existing?.host ?? '');
  const [port, setPort] = useState(String(existing?.port ?? 22));
  const [username, setUsername] = useState(existing?.username ?? '');
  const [defaultDir, setDefaultDir] = useState(existing?.defaultDir ?? '');
  const [auth, setAuth] = useState<AuthChoice>(existing ? (existing.auth === 'password' ? 'password' : 'key') : 'password');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [publicKey, setPublicKey] = useState(existing?.publicKey ?? '');
  const [generatedKey, setGeneratedKey] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'test' | 'gen' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: isNew ? 'New connection' : 'Edit connection' });
  }, [navigation, isNew]);

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!host.trim()) e.host = 'Enter a host name or IP address';
    else if (/\s/.test(host.trim())) e.host = 'No spaces in a host name';
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) e.port = '1–65535';
    if (!username.trim()) e.username = 'Enter the SSH username';
    if (defaultDir && !defaultDir.startsWith('/') && !defaultDir.startsWith('~')) e.defaultDir = 'Use an absolute path (or ~/…)';
    const needsSecret = !existing || (existing.auth === 'password') !== (auth === 'password');
    if (auth === 'password' && needsSecret && !password) e.password = 'Enter the password';
    if (auth === 'key' && needsSecret && !privateKey.trim() && !generatedKey) e.privateKey = 'Paste a private key, or generate one';
    if (auth === 'generate' && !generatedKey && !existing?.publicKey) e.privateKey = 'Generate a key first';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  /** Writes secrets (only those typed) and the connection record. */
  const persist = async (): Promise<Connection> => {
    const ids = secretIds(id);
    const method = auth === 'password' ? 'password' : 'key';
    if (method === 'password' && password) await ssh.saveSecret(ids.secret, password);
    if (auth === 'key' && privateKey.trim()) {
      await ssh.saveSecret(ids.secret, privateKey.trim() + '\n');
      if (passphrase) await ssh.saveSecret(ids.passphrase, passphrase);
      else await ssh.deleteSecret(ids.passphrase);
    }
    const hostChanged = existing && (existing.host !== host.trim() || existing.port !== Number(port));
    const conn: Connection = {
      id,
      name: name.trim() || `${username.trim()}@${host.trim()}`,
      host: host.trim(),
      port: Number(port),
      username: username.trim(),
      auth: method,
      publicKey: method === 'key' ? (auth === 'key' && privateKey.trim() ? undefined : publicKey || undefined) : undefined,
      hasPassphrase: auth === 'key' ? (privateKey.trim() ? !!passphrase : existing?.hasPassphrase ?? false) : false,
      defaultDir: defaultDir.trim(),
      hostKey: hostChanged ? undefined : existing?.hostKey,
      hostKeyType: hostChanged ? undefined : existing?.hostKeyType,
      createdAt: existing?.createdAt ?? Date.now(),
      lastConnectedAt: existing?.lastConnectedAt,
    };
    useConnections.getState().upsert(conn);
    setPassword('');
    setPrivateKey('');
    setPassphrase('');
    return conn;
  };

  const save = async () => {
    if (!validate()) return;
    setBusy('save');
    try {
      await persist();
      navigation.goBack();
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    if (!validate()) return;
    setBusy('test');
    setResult(null);
    try {
      await persist();
      const info = await testConnection(id);
      setResult({ ok: true, text: `Connected.\n${info}` });
    } catch (e) {
      setResult({ ok: false, text: describeError(e) });
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    if (generatedKey || existing?.auth === 'key') {
      const ok = await dialog.confirm({
        title: 'Replace the key?',
        message: 'A new key pair replaces the current one. Servers that trust the old public key will stop accepting this phone until you add the new one.',
        confirmText: 'Generate new key',
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy('gen');
    try {
      const pub = await ssh.generateKeyPair(secretIds(id).secret, `mobilecode@${Platform.OS}`);
      await ssh.deleteSecret(secretIds(id).passphrase);
      setPublicKey(pub);
      setGeneratedKey(true);
      // The secret is already replaced: keep the saved record consistent even if the form is not saved.
      if (existing) useConnections.getState().patch(id, { auth: 'key', publicKey: pub, hasPassphrase: false });
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const resetHostKey = async () => {
    const ok = await dialog.confirm({
      title: 'Forget the pinned server key?',
      message: 'Only do this if you know why the server key changed (e.g. the server was reinstalled). You will be asked to verify the new fingerprint.',
      confirmText: 'Forget key',
      destructive: true,
    });
    if (ok && existing) useConnections.getState().patch(existing.id, { hostKey: undefined, hostKeyType: undefined });
  };

  return (
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={s.flex} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <TextField label="Name" value={name} onChangeText={setName} placeholder="My VPS" autoCapitalize="words" />
        <View style={s.row}>
          <View style={s.hostCol}>
            <TextField label="Host / IP" value={host} onChangeText={setHost} placeholder="203.0.113.10" error={errors.host} keyboardType="url" />
          </View>
          <View style={s.portCol}>
            <TextField label="Port" value={port} onChangeText={setPort} keyboardType="number-pad" error={errors.port} />
          </View>
        </View>
        <TextField label="Username" value={username} onChangeText={setUsername} placeholder="ubuntu" error={errors.username} />
        <TextField
          label="Default project folder"
          value={defaultDir}
          onChangeText={setDefaultDir}
          placeholder="~/projects (optional)"
          error={errors.defaultDir}
        />

        <Text style={s.label}>Authentication</Text>
        <Segmented<AuthChoice>
          value={auth}
          onChange={setAuth}
          options={[
            { value: 'password', label: 'Password' },
            { value: 'key', label: 'Private key' },
            { value: 'generate', label: 'New key' },
          ]}
        />
        <View style={s.gap} />
        {auth === 'password' ? (
          <TextField
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder={existing?.auth === 'password' ? '•••••• (saved — type to replace)' : ''}
            error={errors.password}
            hint="Stored encrypted with the Android Keystore. Never shown again or logged."
          />
        ) : null}
        {auth === 'key' ? (
          <>
            <TextField
              label="Private key (OpenSSH / PEM)"
              value={privateKey}
              onChangeText={setPrivateKey}
              multiline
              placeholder={existing?.auth === 'key' ? 'Saved — paste to replace' : '-----BEGIN OPENSSH PRIVATE KEY-----'}
              error={errors.privateKey}
            />
            <TextField label="Passphrase (if the key has one)" value={passphrase} onChangeText={setPassphrase} secureTextEntry />
          </>
        ) : null}
        {auth === 'generate' ? (
          <View>
            <Text style={s.help}>
              Creates an ed25519 key on this phone. The private key never leaves the device; add the public key to the server's
              ~/.ssh/authorized_keys.
            </Text>
            <Button title={publicKey ? 'Generate a new key' : 'Generate key'} icon="key" variant="secondary" busy={busy === 'gen'} onPress={generate} />
            {errors.privateKey ? <Text style={s.error}>{errors.privateKey}</Text> : null}
          </View>
        ) : null}
        {publicKey && auth !== 'password' ? (
          <View style={s.pubBox}>
            <Text style={s.label}>Public key</Text>
            <Text style={s.mono} selectable>
              {publicKey}
            </Text>
            <View style={s.row}>
              <Button title="Copy" icon="copy" compact variant="secondary" onPress={() => { Clipboard.setString(publicKey); toast('Public key copied'); }} />
              <Button title="Share" icon="export" compact variant="secondary" onPress={() => Share.share({ message: publicKey })} />
            </View>
            <Text style={s.help}>On the server: echo '…' &gt;&gt; ~/.ssh/authorized_keys</Text>
          </View>
        ) : null}

        {existing?.hostKey ? (
          <View style={s.pubBox}>
            <Text style={s.label}>Pinned server key</Text>
            <Text style={s.mono} selectable>
              {existing.hostKeyType} {existing.hostKey}
            </Text>
            <Button title="Forget pinned key" compact variant="ghost" onPress={resetHostKey} />
          </View>
        ) : null}

        {result ? <Banner kind={result.ok ? 'info' : 'error'} text={result.text} /> : null}
        <View style={[s.row, s.actions]}>
          <Button title="Test" icon="plug" variant="secondary" busy={busy === 'test'} onPress={test} style={s.flex} />
          <Button title="Save" icon="check" busy={busy === 'save'} onPress={save} style={s.flex} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    content: { padding: spacing.lg, paddingBottom: 80, backgroundColor: c.bg, flexGrow: 1 },
    row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    hostCol: { flex: 3 },
    portCol: { flex: 1 },
    label: { color: c.textMuted, fontSize: font.sm, marginBottom: spacing.xs, fontWeight: '600' },
    gap: { height: spacing.md },
    help: { color: c.textMuted, fontSize: font.sm, lineHeight: 18, marginVertical: spacing.sm },
    error: { color: c.danger, fontSize: font.sm, marginTop: spacing.xs },
    pubBox: { backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.md, marginVertical: spacing.md, gap: spacing.sm },
    mono: { color: c.text, fontFamily: font.mono, fontSize: font.xs },
    actions: { marginTop: spacing.lg },
  });
