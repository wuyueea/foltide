import { Readable } from 'node:stream'
import { spec } from 'node:test/reporters'

// Use the file's own counts. The outer runner can count an empty name match as a pass.
export default async function* report(source) {
  const events = Readable.from(source)
  events.on('data', ({type, data}) => {
    if (type === 'test:summary' && data.file) process.send?.({counts:data.counts})
  })
  yield* events.pipe(spec())
}
