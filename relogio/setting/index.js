// Tela de configuração dentro do app Zepp no celular.
const ACCENTS = [
  ['', 'Igual ao app web', '#555555'],
  ['#7c5cff', 'Roxo', '#7c5cff'],
  ['#2f7cf6', 'Azul', '#2f7cf6'],
  ['#0fb5c9', 'Ciano', '#0fb5c9'],
  ['#22a55a', 'Verde', '#22a55a'],
  ['#e0a800', 'Amarelo', '#e0a800'],
  ['#f07a18', 'Laranja', '#f07a18'],
  ['#e5484d', 'Vermelho', '#e5484d'],
  ['#e0408f', 'Rosa', '#e0408f'],
  ['#8b8d98', 'Grafite', '#8b8d98'],
]

AppSettingsPage({
  build(props) {
    const s = props.settingsStorage
    const field = (label, key, placeholder = '') =>
      View({ style: { marginBottom: '6px' } }, [
        TextInput({
          label,
          placeholder,
          value: s.getItem(key) || '',
          labelStyle: { fontSize: '14px', color: '#666' },
          subStyle: { fontSize: '15px', color: '#222', wordBreak: 'break-all' },
          onChange: (val) => s.setItem(key, String(val).trim()),
        }),
      ])
    const current = s.getItem('accent') || ''
    const accentButtons = ACCENTS.map(([value, label, bg]) =>
      Button({
        label: (current === value ? '✓ ' : '') + label,
        style: {
          fontSize: '13px',
          borderRadius: '18px',
          background: bg,
          color: 'white',
          margin: '4px',
          padding: '0 12px',
          border: current === value ? '2px solid #111' : '2px solid transparent',
        },
        onClick: () => s.setItem('accent', value),
      })
    )

    return View({ style: { padding: '16px 20px' } }, [
      Text({ paragraph: true, style: { fontSize: '18px', fontWeight: 'bold', marginBottom: '6px' } }, 'Cofre de Notas'),
      Text(
        { paragraph: true, style: { fontSize: '13px', color: '#666', marginBottom: '14px' } },
        'Use os mesmos dados do app Cofre (⚙ Configurações). O token fica salvo só neste celular.'
      ),
      field('Usuário do GitHub', 'owner', 'seu-usuario'),
      field('Repositório', 'repo', 'minhas-notas'),
      field('Branch', 'branch', 'main'),
      field('Token (github_pat_…)', 'token', 'cole o token aqui'),
      field('Pasta para notas criadas no relógio (opcional)', 'folder', 'ex.: Relógio — vazio = raiz'),
      Text({ paragraph: true, style: { fontSize: '14px', color: '#666', margin: '14px 0 4px' } }, 'Cor de destaque no relógio'),
      View({ style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } }, accentButtons),
      Text(
        { paragraph: true, style: { fontSize: '12px', color: '#888', marginTop: '4px' } },
        'A nova cor aparece no relógio na próxima vez que a lista for atualizada.'
      ),
      Text(
        { paragraph: true, style: { fontSize: '12px', color: '#888', marginTop: '16px' } },
        s.getItem('token') ? '✓ Token salvo' : 'Nenhum token salvo ainda'
      ),
    ])
  },
})
