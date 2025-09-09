# encoding: UTF-8
if defined?(Gabster::DynAttrInspector::BOOT_DONE)
  return
end

require_relative 'version'
require_relative 'dynamic_attr_lister_desc'
require_relative 'safe_attr_cleaner_advanced'

module Gabster
  module DynAttrInspector
    BOOT_DONE = true unless defined?(BOOT_DONE)
  end
end
#edição 1