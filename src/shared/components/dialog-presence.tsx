import { Component, type ReactElement } from 'react'
import { DialogExitContext } from '@/shared/ui/dialog-presence'
import { prefersReducedMotion } from '@/shared/lib/motion'

type Props = { children: ReactElement | null | undefined | false | '' | 0 }
type State = { last: ReactElement | null }

// Retain the last committed dialog for Base UI's exit animation without scheduling
// a second render for every new child element.
export class DialogPresence extends Component<Props, State> {
  state: State = { last: null }

  static getDerivedStateFromProps({ children }: Props, state: State) {
    if (children && state.last !== children) return { last: children }
    if (!Element.prototype.getAnimations || prefersReducedMotion()) return { last: null }
    return null
  }

  private finish = () => {
    if (!this.props.children) this.setState({ last: null })
  }

  render() {
    if (!this.state.last) return null
    return (
      <DialogExitContext.Provider value={this.props.children ? null : this.finish}>
        {this.state.last}
      </DialogExitContext.Provider>
    )
  }
}
