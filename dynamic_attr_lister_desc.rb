# encoding: UTF-8
# v4.3.3 — Selecionado usa camadas da seleção (fallback tag ativa);
# suporte a inserção "somente na camada selecionada" (flag in_selected_layer);
# oculta chaves internas (e todas que começam com "_"); remoção normalizada.

require 'json'
require 'cgi'
require 'time'
require 'fileutils'

SERVER_STD_OK = begin
  require 'webrick'
  require 'net/http'
  require 'uri'
  true
rescue LoadError
  false
end unless defined?(SERVER_STD_OK)

module Gabster
  module DynAttrInspector
    EXTENSION_NAME = 'Dynamic Attr Inspector (Desc)'.freeze unless const_defined?(:EXTENSION_NAME)
    DYN_DICT       = 'dynamic_attributes'.freeze unless const_defined?(:DYN_DICT)

    INTERNAL_KEYS = %w[
      _formatversion _lastmodified _mversion _version _hasmovingattributes
      _apply_defaults _lenformula _heightformula _widthformula _label
      _copy _behaviorattributes _options _path _menu _componentname
      _dc_original_instance_name _instance_guid _attribute_names _formulaoptions
    ].freeze unless const_defined?(:INTERNAL_KEYS)

    RELATED_SUFFIXES = %w[
      _access _label _formula _options _onclick _format _units _hide
      _min _max _slider _ticks _classname _tooltip _list _readonly
      _delta _step _path _dc_version _dc_name _type _order
    ].freeze unless const_defined?(:RELATED_SUFFIXES)

    PREF_NS = 'GabsterDynAttrInspector'.freeze unless const_defined?(:PREF_NS)

    unless const_defined?(:SERVER_PORT)
      SERVER_PORT = 45678
      SERVER_BIND = '127.0.0.1'
      SERVER_BASE = 'http://' + SERVER_BIND + ':' + SERVER_PORT.to_s
    end

    def self.pref(key, default=nil)  Sketchup.read_default(PREF_NS, key, default) end
    def self.set_pref(key, value)    Sketchup.write_default(PREF_NS, key, value) end
    def self.normalize_attr_key(s)   s.to_s.strip.downcase.gsub('.', '_') end

    def self.current_author
      a = pref('author', nil)
      return a unless a.to_s.strip.empty?
      suggested = ENV['USERNAME'] || ENV['USER'] || 'autor'
      result = UI.inputbox(['Autor para versionamento:'], [suggested], 'Configurar autor (uma vez)')
      if result
        set_pref('author', result[0].to_s)
        return result[0].to_s
      end
      suggested
    end

    # ==== storage local/servidor ====
    def self.data_dir
      home = File.expand_path('~')
      dir = if Sketchup.platform == :platform_osx
        File.join(home, 'Library', 'Application Support', 'Gabster')
      else
        appdata = ENV['APPDATA'] || home
        File.join(appdata, 'Gabster')
      end
      Dir.mkdir(dir) unless Dir.exist?(dir)
      dir
    end
    def self.db_path; File.join(data_dir, 'dyn_attr_db.json'); end
    def self.ensure_db_file; return if File.exist?(db_path); File.open(db_path, 'w:UTF-8'){|f| f.write('{"entries":{},"history":{}}')} end

    def self.start_server_if_needed
      ensure_db_file
      return if pref('remote_url', '').to_s.strip.size > 0
      return unless SERVER_STD_OK
      return if defined?(@server_started) && @server_started

      @db_mutex = Mutex.new
      @server_thread = Thread.new do
        begin
          server = WEBrick::HTTPServer.new(Port: SERVER_PORT, BindAddress: SERVER_BIND, Logger: WEBrick::Log.new(nil, 0), AccessLog: [])
          server.mount_proc('/ping'){ |_req, res| res.body = 'ok' }
          server.mount_proc('/attrs'){ |_req, res|
            res['Content-Type'] = 'application/json; charset=utf-8'
            json = File.read(db_path, encoding: 'UTF-8') rescue '{"entries":{},"history":{}}'
            res.body = json
          }
          server.mount_proc('/attrs/save') do |req, res|
            begin
              payload = JSON.parse(req.body.to_s)
              list = payload['entries'] || []
              author = pref('author', ENV['USERNAME'] || 'autor').to_s
              now = Time.now.utc.iso8601
              @db_mutex.synchronize do
                data = JSON.parse(File.read(db_path, encoding: 'UTF-8')) rescue { 'entries' => {}, 'history' => {} }
                data['entries'] ||= {}
                data['history'] ||= {}
                list.each do |row|
                  name = (row['name'] || '').to_s
                  desc = (row['desc'] || '').to_s
                  remove      = !!row['remove']
                  allow_empty = !!row['allow_empty']
                  next if name.empty?

                  if remove
                    norm = normalize_attr_key(name)
                    data['entries'].keys.each { |k| data['entries'].delete(k) if normalize_attr_key(k) == norm }
                    next
                  end

                  next if desc.empty? && !allow_empty

                  prev = data['entries'][name]
                  ver = prev && prev['version'].to_i > 0 ? prev['version'].to_i + 1 : 1
                  entry = { 'desc' => desc, 'author' => author, 'updated_at' => now, 'version' => ver }
                  (data['history'][name] ||= []) << entry
                  data['entries'][name] = entry
                end
                File.open(db_path, 'w:UTF-8'){|f| f.write(JSON.pretty_generate(data)) }
              end
              res['Content-Type'] = 'application/json'
              res.body = '{"ok":true}'
            rescue => e
              res.status = 500
              res.body = { ok:false, error:e.message }.to_json
            end
          end
          trap('INT'){ server.shutdown }; trap('TERM'){ server.shutdown }
          @server_started = true
          server.start
        rescue => e
          UI.messagebox("Falha ao iniciar servidor local: #{e.message}")
        end
      end
      sleep 0.2
    end

    def self.server_base
      url = pref('remote_url', '').to_s.strip
      return url unless url.empty?
      SERVER_BASE
    end

    def self.fetch_server_entries
      ensure_db_file
      base = server_base
      if SERVER_STD_OK && base =~ /^https?:\/\//
        uri = URI.parse(base + '/attrs')
        begin
          res = Net::HTTP.get_response(uri)
          if res.code.to_i == 200
            json = JSON.parse(res.body) rescue { 'entries' => {} }
            entries = json['entries'] || {}
            return entries.map { |name, h|
              h ||= {}
              { name: name.to_s, desc: (h['desc'] || '').to_s, author: (h['author'] || '').to_s,
                updated_at: (h['updated_at'] || '').to_s, version: (h['version'] || 0).to_i }
            }.sort_by { |r| r[:name] }
          end
        rescue; end
      end
      begin
        data = JSON.parse(File.read(db_path, encoding:'UTF-8'))
        entries = data['entries'] || {}
        entries.map { |name, h|
          h ||= {}
          { name: name.to_s, desc: (h['desc'] || '').to_s, author: (h['author'] || '').to_s,
            updated_at: (h['updated_at'] || '').to_s, version: (h['version'] || 0).to_i }
        }.sort_by { |r| r[:name] }
      rescue
        []
      end
    end

    def self.save_server_entries(entries)
      ensure_db_file
      author = current_author
      base   = server_base
      if SERVER_STD_OK && base =~ /^https?:\/\//
        uri = URI.parse(base + '/attrs/save')
        req = Net::HTTP::Post.new(uri)
        req['Content-Type'] = 'application/json'
        req.body = { entries: entries, author: author }.to_json
        begin
          res = Net::HTTP.start(uri.host, uri.port, read_timeout: 4){|http| http.request(req)}
          return res.code.to_i == 200
        rescue; end
      end
      begin
        data = JSON.parse(File.read(db_path, encoding:'UTF-8')) rescue { 'entries' => {}, 'history' => {} }
        data['entries'] ||= {}
        data['history'] ||= {}
        now = Time.now.utc.iso8601
        entries.each do |row|
          name = (row['name'] || '').to_s
          desc = (row['desc'] || '').to_s
          remove      = !!row['remove']
          allow_empty = !!row['allow_empty']
          next if name.empty?

          if remove
            norm = normalize_attr_key(name)
            data['entries'].keys.each { |k| data['entries'].delete(k) if normalize_attr_key(k) == norm }
            next
          end

          next if desc.empty? && !allow_empty

          prev = data['entries'][name]
          ver = prev && prev['version'].to_i > 0 ? prev['version'].to_i + 1 : 1
          entry = { 'desc' => desc, 'author': author, 'updated_at': now, 'version': ver }
          (data['history'][name] ||= []) << entry
          data['entries'][name] = entry
        end
        File.open(db_path, 'w:UTF-8'){|f| f.write(JSON.pretty_generate(data)) }
        true
      rescue
        false
      end
    end

    # ==== utilidades de modelo ====
    def self.collect_instances_recursive(entities, out)
      entities.grep(Sketchup::ComponentInstance).each do |ci|
        out << ci
        begin; collect_instances_recursive(ci.definition.entities, out); rescue; end
      end
      entities.grep(Sketchup::Group).each do |g|
        out << g
        begin; collect_instances_recursive(g.entities, out); rescue; end
      end
      out
    end
    def self.all_component_instances_deep
      m = Sketchup.active_model
      collect_instances_recursive(m.entities, []).uniq
    end
    def self.instances_in_selection_tree
      roots = selection_components
      out = []
      roots.each do |e|
        if e.is_a?(Sketchup::ComponentInstance)
          out << e
          begin; collect_instances_recursive(e.definition.entities, out); rescue; end
        elsif e.is_a?(Sketchup::Group)
          out << e
          begin; collect_instances_recursive(e.entities, out); rescue; end
        end
      end
      out.uniq
    end
    def self.all_component_instances
      model = Sketchup.active_model
      model.entities.grep(Sketchup::ComponentInstance) + model.entities.grep(Sketchup::Group)
    end
    def self.selection_components
      model = Sketchup.active_model
      sel = model.selection
      comps = sel.grep(Sketchup::ComponentInstance) + sel.grep(Sketchup::Group)
      if comps.empty?
        ap = model.active_path rescue nil
        if ap && !ap.empty?
          inst = ap.last
          comps = [inst] if inst.is_a?(Sketchup::ComponentInstance) || inst.is_a?(Sketchup::Group)
        end
      end
      comps
    end
    def self.active_tag_name
      m = Sketchup.active_model
      layer = (m.respond_to?(:active_layer) ? m.active_layer : nil) rescue nil
      (layer && layer.respond_to?(:name)) ? layer.name.to_s : ''
    end

    # === NOVOS: utilitários de CAMADA DA SELEÇÃO ===
    def self.selection_tag_names
      selection_components.map { |c|
        begin
          lay = c.layer
          lay && lay.name
        rescue
          nil
        end
      }.compact.uniq
    end

    def self.components_in_tag(tag_name)
      return [] if tag_name.to_s.empty?
      all_component_instances_deep.select { |c| (c.layer && c.layer.name == tag_name) rescue false }
    end

    def self.components_in_tags(tag_names)
      set = tag_names.map(&:to_s)
      all_component_instances_deep.select { |c|
        begin
          lay = c.layer
          lay && set.include?(lay.name)
        rescue
          false
        end
      }
    end

    # coleta chaves (instância+definição) filtrando internas/sufixos
    def self.collect_keys_for(components, include_related: true)
      keys = []
      components.each do |comp|
        inst_dyn = comp.attribute_dictionaries && comp.attribute_dictionaries[DYN_DICT]
        defn_dyn = comp.respond_to?(:definition) && comp.definition.attribute_dictionaries && comp.definition.attribute_dictionaries[DYN_DICT]
        [defn_dyn, inst_dyn].compact.each { |dict| dict.each_key { |k| keys << k.to_s } }
      end
      keys.uniq!
      keys.reject! { |k| INTERNAL_KEYS.include?(k) || k.start_with?('_') }
      unless include_related
        keys.reject! { |k| RELATED_SUFFIXES.any? { |s| k.end_with?(s) } }
        keys.reject! { |k| k.end_with?('_label') }
      end
      keys
    end

    def self.generate_csv(rows)
      headers = %w[Atributo Versao Autor AtualizadoEm Descricao]
      lines = [headers.join(';')]
      rows.each do |r|
        a = r['name'].to_s.gsub(';', ',')
        v = (r['version'] || '').to_s
        au = (r['author'] || '').to_s.gsub(';', ',')
        up = (r['updated_at'] || '').to_s
        d = (r['desc'] || '').to_s.gsub("\n", ' ').gsub(';', ',')
        lines << [a, v, au, up, d].join(';')
      end
      lines.join("\n")
    end

    def self.force_dc_redraw!(instances)
      instances.each do |inst|
        begin
          dict = inst.attribute_dictionary(DYN_DICT, true)
          prev = (dict['_apply_defaults'] || '0').to_s
          dict['_apply_defaults'] = (prev == '1' ? '0' : '1')
        rescue; end
      end
    end

    # ==== UI ====
    def self.run; abrir_visualizador; end

    def self.abrir_visualizador
      start_server_if_needed

      @dialog_visualizador ||= nil
      caminho_html = File.join(__dir__, 'ui' ,'dyn_attr.html')

      if @dialog_visualizador && @dialog_visualizador.visible?
        @dialog_visualizador.execute_script('location.reload();')
        return
      end

      @dialog_visualizador = UI::HtmlDialog.new(
        dialog_title: 'Atributos Dinâmicos — Descrições',
        preferences_key: 'gabster_dyn_attr_inspector_desc',
        scrollable: true, resizable: true, width: 450, height: 900,
        style: UI::HtmlDialog::STYLE_DIALOG
      )
      @dialog_visualizador.set_file(caminho_html)

      # READY: usar camadas da seleção (fallback: tag ativa)
      @dialog_visualizador.add_action_callback('ready') do |_d, _|
        begin
          sel_tags = selection_tag_names
          comps    = sel_tags.any? ? components_in_tags(sel_tags) : components_in_tag(active_tag_name)

          entries  = fetch_server_entries
          map_desc = {}; entries.each { |r| map_desc[r[:name]] = r[:desc] }

          rows_cadastrados = entries.map { |r|
            { name: r[:name], desc: r[:desc], author: r[:author], updated_at: r[:updated_at], version: r[:version] }
          }

          keys = collect_keys_for(comps, include_related: false).sort
          rows_selecionado = keys.map { |k|
            { name: k, desc: (map_desc[k] || ''), author: '', updated_at: '', version: 0 }
          }

          payload = {
            has_selection: comps.any?,
            cadastrados: rows_cadastrados,
            selecionado: rows_selecionado,
            novos: rows_cadastrados
          }
          @dialog_visualizador.execute_script("window.__initData(#{payload.to_json})")

          @dialog_visualizador.call('refreshFromServer', 'go') rescue nil if pref('auto_refresh', true)
        rescue => e
          UI.messagebox("Erro na inicialização: #{e.message}")
        end
      end

      @dialog_visualizador.add_action_callback('saveToServer') do |_d, json|
        begin
          data = JSON.parse(json)
          ok   = save_server_entries(data)

          entries = fetch_server_entries
          @dialog_visualizador.execute_script("replaceCadastradosFull(#{entries.to_json})")
          map = {}; entries.each { |r| map[r[:name]] = r[:desc] }
          @dialog_visualizador.execute_script("applyServerDescriptions(#{map.to_json})")

          removed_names = data.select { |r| r['remove'] }.map { |r| r['name'] }.uniq
          if removed_names.any?
            @dialog_visualizador.execute_script("onServerRemoved(#{removed_names.to_json})")
          end

          UI.messagebox(ok ? 'Sincronizado.' : 'Falha ao salvar.')
        rescue => e
          UI.messagebox("Erro: #{e.message}")
        end
      end

      @dialog_visualizador.add_action_callback('refreshFromServer') do |_d, _|
        begin
          entries = fetch_server_entries
          @dialog_visualizador.execute_script("replaceCadastradosFull(#{entries.to_json})")
          map = {}; entries.each { |r| map[r[:name]] = r[:desc] }
          @dialog_visualizador.execute_script("applyServerDescriptions(#{map.to_json})")
        rescue => e
          UI.messagebox("Erro no refresh: #{e.message}")
        end
      end

      @dialog_visualizador.add_action_callback('refreshSelected') do |_d, _|
        begin
          sel_tags = selection_tag_names
          comps    = sel_tags.any? ? components_in_tags(sel_tags) : components_in_tag(active_tag_name)

          entries  = fetch_server_entries
          map_desc = {}; entries.each { |r| map_desc[r[:name]] = r[:desc] }

          keys = collect_keys_for(comps, include_related: false).sort
          rows_sel = keys.map { |k|
            { name: k, desc: (map_desc[k] || ''), author: '', updated_at: '', version: 0 }
          }
          @dialog_visualizador.execute_script("replaceSelecionado(#{rows_sel.to_json})")
        rescue => e
          UI.messagebox("Erro ao atualizar seleção: #{e.message}")
        end
      end

      @dialog_visualizador.add_action_callback('exportCSV') do |_d, json|
        begin
          rows = JSON.parse(json)
          csv  = generate_csv(rows)
          path = UI.savepanel('Salvar CSV', Dir.home, 'atributos_dinamicos.csv')
          File.open(path, 'w:UTF-8'){|f| f.write(csv) } if path
        rescue => e
          UI.messagebox("Erro ao exportar CSV: #{e.message}")
        end
      end

      # === Inserir/Remover atributos ===
      @dialog_visualizador.add_action_callback('applyAttributes') do |_d, json|
        begin
          payload = JSON.parse(json)
          names   = (payload['names'] || []).map { |s| s.to_s }.reject(&:empty?)
          scope   = (payload['scope'] || 'selected')
          values  = payload['values'] || {}
          formulas= payload['formulas'] || {}
          only_selected      = !!payload['only_selected']
          all_components     = !!payload['all_components']
          in_selected_layer  = !!payload['in_selected_layer']
          remove             = !!payload['remove']

          targets =
            if all_components
              sel_tree = instances_in_selection_tree
              sel_tree.empty? ? all_component_instances_deep : sel_tree
            elsif in_selected_layer
              tags = selection_tag_names
              tags.any? ? components_in_tags(tags) : []
            elsif only_selected
              selection_components
            else
              case scope
              when 'all' then all_component_instances
              else selection_components
              end
            end

          if targets.empty?
            UI.messagebox('Nenhum componente alvo encontrado para inserir/remover atributos.')
          else
            m = Sketchup.active_model
            op_name = remove ? 'Remover atributos dinâmicos' : 'Inserir atributos dinâmicos'
            m.start_operation(op_name, true)
            begin
              targets.each do |c|
                if remove
                  dict = c.attribute_dictionary(DYN_DICT, false)
                  next unless dict
                  names.each do |name|
                    next if name.to_s.strip.empty?
                    begin
                      dict.delete_key(name)
                      dict.delete_key("#{name}_formula") rescue nil
                    rescue; end
                  end
                else
                  dict = c.attribute_dictionary(DYN_DICT, true)
                  names.each do |name|
                    next if name.start_with?('_')
                    v = values[name]
                    if v && v.to_s.start_with?('=')
                      dict["#{name}_formula"] = v.to_s
                    else
                      dict[name] = v.nil? ? (dict[name] || '') : v.to_s
                    end
                    f = formulas[name]
                    if f && !f.to_s.strip.empty?
                      dict["#{name}_formula"] = f.to_s
                    end
                  end
                end
              end
              force_dc_redraw!(targets)
              m.commit_operation
            rescue => e
              m.abort_operation
              UI.messagebox("Erro ao #{remove ? 'remover' : 'inserir'} atributos: #{e.message}")
            end
          end
        rescue => e
          UI.messagebox("Erro (payload): #{e.message}")
        end
      end

      @dialog_visualizador.show
    end

    # ==== Menus / Toolbar (inalterados) ====
    unless @menu_added
      UI.add_context_menu_handler do |menu|
        menu.add_separator
        menu.add_item(EXTENSION_NAME) { self.run }
      end
      UI.menu('Plugins').add_item(EXTENSION_NAME) { self.run }
      UI.menu('Plugins').add_item('Configurar Servidor…') { self.configure_server }
      UI.menu('Plugins').add_item('Atualizar do Servidor') do
        @dialog_visualizador && @dialog_visualizador.call('refreshFromServer', 'go') rescue nil
      end
      @menu_added = true
    end

    unless @toolbar_built
      tb = UI::Toolbar.new('Gabster Atributos')
      icon_dir = File.expand_path(File.join(__dir__, 'ui', 'icons'))
      get_icon = lambda { |filename|
        p = File.expand_path(File.join(icon_dir, filename.to_s))
        File.exist?(p) ? p : nil
      }
      apply_icons = lambda { |cmd, base|
        small = get_icon.call("#{base}16.png"); large = get_icon.call("#{base}24.png")
        cmd.small_icon = small || large if (small || large)
        cmd.large_icon = large if large
      }
      cmd_open = UI::Command.new('Atributos') { self.run }
      cmd_open.tooltip = 'Abrir Atributos Dinâmicos'
      cmd_open.status_bar_text = 'Abre o painel de descrições/atributos'
      apply_icons.call(cmd_open, 'attr')

      cmd_refresh = UI::Command.new('Atualizar') do
        begin
          if @dialog_visualizador && @dialog_visualizador.visible?
            @dialog_visualizador.call('refreshFromServer', 'go')
          else
            self.run
          end
        rescue => e
          UI.messagebox("Erro no refresh: #{e.message}")
        end
      end
      cmd_refresh.tooltip = 'Atualizar descrições do servidor'
      cmd_refresh.status_bar_text = 'Baixa novamente as descrições do servidor'
      apply_icons.call(cmd_refresh, 'refresh')

      cmd_server = UI::Command.new('Servidor…') { self.configure_server }
      cmd_server.tooltip = 'Configurar URL do servidor e auto-refresh'
      cmd_server.status_bar_text = 'Abre as preferências do servidor'
      apply_icons.call(cmd_server, 'server')

      tb.add_item(cmd_open)
      tb.add_separator
      tb.add_item(cmd_refresh)
      tb.add_item(cmd_server)
      tb.show
      @toolbar_built = true
    end
  end
end
