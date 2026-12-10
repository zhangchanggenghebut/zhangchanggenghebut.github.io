// Render the booking section from each actual Jekyll page definition.
const fs = require('node:fs');
const path = require('node:path');
const {Liquid} = require('liquidjs');
const YAML = require('yaml');

async function render(root, destination, endpoint) {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const engine = new Liquid({root: path.join(root, '_includes'), dynamicPartials: false});
  engine.registerFilter('relative_url', value => value);
  const site = {
    booking_backend: 'outlook', booking_outlook_api: endpoint, user_email: 'manager@example.test',
    data: {equipment_booking_labels: YAML.parse(read('_data/equipment_booking_labels.yml'))}
  };
  const manifest = {};
  for (const filename of fs.readdirSync(root).filter(name => /^calendar.*\.md$/.test(name))) {
    const markdown = read(filename);
    const {lang} = YAML.parse(markdown.split('---')[1]);
    const [, device] = markdown.match(/{% include equipment-booking\.html device="([^"]+)" %}/);
    const output = filename.replace(/\.md$/, '.html');
    const section = await engine.parseAndRender(read('_includes/equipment-booking.html'), {
      site, page: {lang}, include: {device}
    });
    fs.writeFileSync(path.join(destination, output),
      '<!doctype html><html lang="' + lang + '"><meta charset="utf-8"><body>' + section + '</body></html>');
    (manifest[device] ??= {})[lang] = output;
  }
  process.stdout.write(JSON.stringify(manifest));
}
render(...process.argv.slice(2)).catch(err => {console.error(err); process.exitCode = 1;});
