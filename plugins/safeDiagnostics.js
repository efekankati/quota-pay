// Keep fixed event labels, never arbitrary error objects or interpolated identifiers.
// Restrict the transform to our bundled application, including OTA and Web.
module.exports = ({ types: t }) => ({
  visitor: {
    CallExpression(path, state) {
      const file = state.filename || '';
      if (!/[\\/]src[\\/]/.test(file) || /[\\/]node_modules[\\/]/.test(file)) return;
      const { callee, arguments: args } = path.node;
      if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.object, { name: 'console' }) ||
          !t.isIdentifier(callee.property) || !['log', 'info', 'debug', 'warn', 'error'].includes(callee.property.name)) return;
      const label = t.isStringLiteral(args[0]) ? args[0] : t.stringLiteral('Application diagnostic');
      path.node.arguments = [label];
    },
  },
});
