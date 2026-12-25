export const zh = {
  title: '网络代理',
  description: '模匠访问各云服务的线路，默认跟随系统代理。',
  mode: {
    label: '代理方式',
    system: {
      title: '跟随系统代理',
      description: '使用 Windows 的系统代理设置。Clash、v2rayN 等软件开启「系统代理」后自动生效。',
      badge: '默认'
    },
    direct: { title: '直连', description: '不使用任何代理，直接访问服务商。' },
    manual: { title: '手动设置', description: '填写 HTTP 或 SOCKS5 代理的地址和端口。' },
    pac: { title: 'PAC 脚本', description: '按 PAC 地址中的规则自动选择代理。' }
  },
  applied: '当前生效：{{mode}}',
  pending: '填写完整后生效，当前仍使用「{{mode}}」。',
  manual: {
    title: '手动代理',
    scheme: '协议',
    host: '地址',
    hostPlaceholder: '127.0.0.1',
    hostHint: '可直接粘贴 127.0.0.1:7890 这样的完整地址，端口将自动填写。',
    port: '端口',
    username: '用户名（选填）',
    password: '密码（选填）',
    passwordLabel: '代理密码',
    passwordPlaceholder: '输入代理密码',
    passwordHint: '仅在代理需要验证身份时填写。',
    passwordUnused: '未填写用户名，此密码当前未使用，可以删除。',
    passwordNeedsUser: '代理需要验证身份时，请先填写用户名。',
    portRange: '{{typed}} 未采用：端口须为 {{min}}–{{max}}，当前仍为 {{port}}。',
    bypass: '直连名单（选填）',
    bypassPlaceholder: 'localhost, 127.0.0.1, *.example.com',
    bypassHint: '访问这些地址时不使用代理，以逗号分隔。',
    hostRequired: '请填写代理地址',
    hostInvalid: '地址格式不正确，请填写主机名或 IP，例如 127.0.0.1'
  },
  pac: {
    title: 'PAC 脚本',
    url: 'PAC 地址',
    placeholder: 'http://127.0.0.1:7890/proxy.pac',
    required: '请填写 PAC 地址',
    invalid: '请填写以 http://、https:// 或 file:// 开头的地址'
  },
  plainHosts: {
    title: '允许明文连接的局域网主机',
    hint: '这些主机上的服务地址可使用 http://。',
    remove: '移除',
    removeLabel: '移除 {{host}}'
  },
  leftover: {
    title: '已保存的代理密码',
    label: '密码',
    hint: '此密码来自之前的手动代理，「{{mode}}」不使用此密码，可以删除。'
  },
  probe: {
    title: '连接测试',
    description: '检查各服务能否连通，以及所用的线路和耗时。',
    run: '测试连接',
    rerun: '重新测试',
    fallback: '尚未填写密钥，将测试各生成服务的官方地址。',
    idle: '尚未测试',
    column: { service: '服务', route: '线路', result: '结果', latency: '耗时' },
    direct: '直连',
    unresolved: '无法解析线路',
    pacRoute: 'PAC 脚本（未加载）',
    notSent: '请求未发出',
    reachable: '可达',
    httpStatus: 'HTTP {{status}}',
    unreachable: '不可达',
    testing: '测试中',
    ms: '{{ms}} 毫秒',
    testedAt: '{{time}}测试',
    stale: '代理设置已更改，以下为更改前的结果。',
    failed: '连接测试未完成',
    statusNote: '收到应答即为连通，包括 401、404 等状态码。'
  }
}

export const en: typeof zh = {
  title: 'Network proxy',
  description: 'The route Modelwright uses to reach the cloud services. It follows the system proxy by default.',
  mode: {
    label: 'Proxy mode',
    system: {
      title: 'Follow the system proxy',
      description: 'Uses the Windows system proxy settings. Clash, v2rayN and similar apps take effect once their “system proxy” mode is on.',
      badge: 'Default'
    },
    direct: { title: 'Direct', description: 'No proxy: connect to the providers directly.' },
    manual: { title: 'Manual', description: 'Enter the address and port of an HTTP or SOCKS5 proxy.' },
    pac: { title: 'PAC script', description: 'Chooses the proxy automatically by the rules of a PAC URL.' }
  },
  applied: 'In effect: {{mode}}',
  pending: 'Takes effect once all fields are filled in. “{{mode}}” is still in use.',
  manual: {
    title: 'Manual proxy',
    scheme: 'Protocol',
    host: 'Host',
    hostPlaceholder: '127.0.0.1',
    hostHint: 'You can paste a full address such as 127.0.0.1:7890; the port is filled in automatically.',
    port: 'Port',
    username: 'User name (optional)',
    password: 'Password (optional)',
    passwordLabel: 'proxy password',
    passwordPlaceholder: 'Enter the proxy password',
    passwordHint: 'Only needed if the proxy requires authentication.',
    passwordUnused: 'No user name is set, so this password is not in use. You can delete it.',
    passwordNeedsUser: 'If the proxy requires authentication, enter the user name first.',
    portRange: '{{typed}} was not applied: the port must be between {{min}} and {{max}}. It is still {{port}}.',
    bypass: 'Bypass list (optional)',
    bypassPlaceholder: 'localhost, 127.0.0.1, *.example.com',
    bypassHint: 'These addresses are reached without the proxy. Separate them with commas.',
    hostRequired: 'Enter the proxy host',
    hostInvalid: 'Invalid address. Enter a host name or IP, e.g. 127.0.0.1'
  },
  pac: {
    title: 'PAC script',
    url: 'PAC URL',
    placeholder: 'http://127.0.0.1:7890/proxy.pac',
    required: 'Enter the PAC URL',
    invalid: 'Enter an address starting with http://, https:// or file://'
  },
  plainHosts: {
    title: 'Local network hosts allowed over plain HTTP',
    hint: 'Service addresses on these hosts may use http://.',
    remove: 'Remove',
    removeLabel: 'Remove {{host}}'
  },
  leftover: {
    title: 'Stored proxy password',
    label: 'Password',
    hint: 'This password belongs to an earlier manual proxy. “{{mode}}” does not use it, so you can delete it.'
  },
  probe: {
    title: 'Connection test',
    description: 'Checks whether each service can be reached, by which route and how fast.',
    run: 'Test connection',
    rerun: 'Test again',
    fallback: 'No key is stored yet, so the official endpoints of the 3D providers are tested.',
    idle: 'Not tested yet',
    column: { service: 'Service', route: 'Route', result: 'Result', latency: 'Time' },
    direct: 'Direct',
    unresolved: 'Could not resolve the route',
    pacRoute: 'PAC script (not loaded)',
    notSent: 'Not sent',
    reachable: 'Reachable',
    httpStatus: 'HTTP {{status}}',
    unreachable: 'Unreachable',
    testing: 'Testing',
    ms: '{{ms}} ms',
    testedAt: 'Tested {{time}}',
    stale: 'The proxy settings have changed. The results below are from before.',
    failed: 'The connection test did not finish',
    statusNote: 'Any answer counts as reachable, including a status such as 401 or 404.'
  }
}

export const ja: typeof zh = {
  title: 'ネットワークプロキシ',
  description: 'Modelwright が各クラウドサービスに接続するときの経路です。既定ではシステムのプロキシに従います。',
  mode: {
    label: 'プロキシの方式',
    system: {
      title: 'システムのプロキシに従う',
      description: 'Windows のシステムプロキシの設定を使います。Clash や v2rayN などで「システムプロキシ」モードをオンにすると、自動で反映されます。',
      badge: '既定'
    },
    direct: {
      title: '直接接続',
      description: 'プロキシを使わず、プロバイダーに直接接続します。'
    },
    manual: {
      title: '手動設定',
      description: 'HTTP または SOCKS5 プロキシのアドレスとポートを入力します。'
    },
    pac: {
      title: 'PAC スクリプト',
      description: 'PAC の URL に書かれたルールに従って、プロキシを自動で選択します。'
    }
  },
  applied: '現在有効：{{mode}}',
  pending: 'すべて入力すると有効になります。現在は「{{mode}}」を使用中です。',
  manual: {
    title: '手動プロキシ',
    scheme: 'プロトコル',
    host: 'アドレス',
    hostPlaceholder: '127.0.0.1',
    hostHint: '127.0.0.1:7890 のような完全なアドレスを貼り付けると、ポートも自動で入力されます。',
    port: 'ポート',
    username: 'ユーザー名（任意）',
    password: 'パスワード（任意）',
    passwordLabel: 'プロキシのパスワード',
    passwordPlaceholder: 'プロキシのパスワードを入力',
    passwordHint: 'プロキシで認証が必要な場合のみ入力してください。',
    passwordUnused: 'ユーザー名が未入力のため、このパスワードは使われていません。削除できます。',
    passwordNeedsUser: 'プロキシで認証が必要な場合は、先にユーザー名を入力してください。',
    portRange: '{{typed}} は反映されませんでした。ポートは {{min}}–{{max}} の範囲で指定してください。現在は {{port}} のままです。',
    bypass: '直接接続のリスト（任意）',
    bypassPlaceholder: 'localhost, 127.0.0.1, *.example.com',
    bypassHint: 'これらのアドレスにはプロキシを使わず接続します。カンマで区切ります。',
    hostRequired: 'プロキシのアドレスを入力してください',
    hostInvalid: 'アドレスの形式が正しくありません。ホスト名または IP（例：127.0.0.1）を入力してください'
  },
  pac: {
    title: 'PAC スクリプト',
    url: 'PAC の URL',
    placeholder: 'http://127.0.0.1:7890/proxy.pac',
    required: 'PAC の URL を入力してください',
    invalid: 'http://、https://、file:// のいずれかで始まるアドレスを入力してください'
  },
  plainHosts: {
    title: '平文接続を許可したローカルネットワークのホスト',
    hint: 'これらのホスト上のサービスのアドレスには http:// を使えます。',
    remove: '削除',
    removeLabel: '{{host}} を削除'
  },
  leftover: {
    title: '保存済みのプロキシのパスワード',
    label: 'パスワード',
    hint: '以前の手動プロキシで使っていたパスワードです。「{{mode}}」では使わないため、削除できます。'
  },
  probe: {
    title: '接続テスト',
    description: '各サービスに接続できるか、経路と所要時間を確認します。',
    run: '接続をテスト',
    rerun: '再テスト',
    fallback: 'API キーが未設定のため、各 3D 生成サービスの公式エンドポイントをテストします。',
    idle: 'まだテストしていません',
    column: {
      service: 'サービス',
      route: '経路',
      result: '結果',
      latency: '所要時間'
    },
    direct: '直接接続',
    unresolved: '経路を解決できませんでした',
    pacRoute: 'PAC スクリプト（未読み込み）',
    notSent: 'リクエスト未送信',
    reachable: '接続可',
    httpStatus: 'HTTP {{status}}',
    unreachable: '接続できません',
    testing: 'テスト中',
    ms: '{{ms}} ms',
    testedAt: 'テスト：{{time}}',
    stale: 'プロキシの設定が変更されました。以下は変更前の結果です。',
    failed: '接続テストが完了しませんでした',
    statusNote: '応答があれば接続できています。401 や 404 などのステータスコードも含みます。'
  }
}
